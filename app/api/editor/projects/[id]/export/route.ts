import { auth } from "@clerk/nextjs/server";
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { NextRequest, NextResponse } from "next/server";
import { clipStorage } from "@/lib/clipping/server";
import { inngest } from "@/lib/inngest/client";
import { studioDatabase } from "@/lib/supabase/admin";
import { workerDatabase } from "@/lib/supabase/worker";
import { cancelEditorProjectRender } from "@/lib/remotion/lambda";
import { stopHyperframesLambdaRender } from "@/lib/hyperframes/lambda-render";
import { EditorExportServiceError, editorExportFields as exportFields, getEditorExportStatus, queueEditorExport, type EditorExportRow } from "@/lib/editor/export-service";

const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

async function responseForExport(db: Awaited<ReturnType<typeof studioDatabase>>, row: EditorExportRow, status = 200) {
  let downloadUrl: string | null = null;
  if (row.status === "completed" && row.output_bucket && row.output_key) {
    if (row.output_bucket.startsWith("supabase:")) {
      const signed = await db.storage.from(row.output_bucket.slice("supabase:".length)).createSignedUrl(row.output_key, 900);
      if (signed.error) throw signed.error;
      downloadUrl = signed.data.signedUrl;
    } else {
      const storage = clipStorage();
      try {
        downloadUrl = await getSignedUrl(storage.client, new GetObjectCommand({ Bucket: row.output_bucket, Key: row.output_key }), { expiresIn: 900 });
      } finally {
        storage.client.destroy();
      }
    }
  }
  return reply({ export: row, downloadUrl }, status);
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (request.headers.get("origin") !== new URL(request.url).origin) return reply({ error: "Invalid request origin." }, 403);
  const { userId } = await auth();
  if (!userId) return reply({ error: "Please sign in to export this video." }, 401);
  const { id: projectId } = await params;
  const body = await request.json().catch(() => null);
  const expectedUpdatedAt = body && typeof body === "object" && !Array.isArray(body) && typeof body.expectedUpdatedAt === "string" ? body.expectedUpdatedAt : "";
  try {
    const queued = await queueEditorExport({ userId, projectId, expectedUpdatedAt });
    return responseForExport(await studioDatabase(), queued.export, queued.httpStatus);
  } catch (error) {
    console.error("Could not queue editor timeline export:", error);
    if (error instanceof EditorExportServiceError) return reply({ code: error.code, ...error.details, error: error.message }, error.status);
    return reply({ error: "Could not start the editor export. Please try again." }, 503);
  }
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { userId } = await auth();
  if (!userId) return reply({ error: "Please sign in to view this export." }, 401);
  const { id: projectId } = await params;
  try {
    const exportId = request.nextUrl.searchParams.get("exportId");
    const status = await getEditorExportStatus({ userId, projectId, ...(exportId ? { exportId } : {}) });
    return reply(status);
  } catch (error) {
    console.error("Could not load editor export status:", error);
    if (error instanceof EditorExportServiceError) return reply({ code: error.code, error: error.message }, error.status);
    return reply({ error: "Could not load the export status." }, 503);
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (request.headers.get("origin") !== new URL(request.url).origin) return reply({ error: "Invalid request origin." }, 403);
  const { userId } = await auth();
  if (!userId) return reply({ error: "Please sign in to cancel this export." }, 401);
  const { id: projectId } = await params;
  const body = await request.json().catch(() => null);
  const exportId = body && typeof body === "object" && !Array.isArray(body) && typeof body.exportId === "string" ? body.exportId : "";
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(projectId) || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(exportId)) {
    return reply({ error: "Invalid editor export." }, 400);
  }

  try {
    const db = await studioDatabase();
    const { data: project, error: projectError } = await db.from("editor_projects").select("id").eq("id", projectId).eq("user_id", userId).maybeSingle();
    if (projectError) throw projectError;
    if (!project) return reply({ error: "Editor project not found." }, 404);
    const { data: exportRow, error: exportError } = await db.from("editor_video_exports")
      .select(`${exportFields},user_id`).eq("id", exportId).eq("project_id", projectId).eq("user_id", userId).maybeSingle();
    if (exportError) throw exportError;
    if (!exportRow) return reply({ error: "Editor export not found." }, 404);
    if (exportRow.status !== "queued" && exportRow.status !== "rendering") {
      return responseForExport(db, exportRow as EditorExportRow, 409);
    }

    const { data: cancelled, error: cancelError } = await workerDatabase().rpc("cancel_editor_video_export", { target_export_id: exportId });
    if (cancelError) throw cancelError;
    if (!cancelled) {
      const { data: current, error: currentError } = await db.from("editor_video_exports").select(exportFields)
        .eq("id", exportId).eq("project_id", projectId).eq("user_id", userId).maybeSingle();
      if (currentError) throw currentError;
      if (!current) return reply({ error: "Editor export not found." }, 404);
      return responseForExport(db, current as EditorExportRow, 409);
    }

    // The worker can publish a render ID while the cancellation RPC waits for
    // its row lock. Read the row after cancellation so cleanup targets that
    // latest render instead of the stale pre-cancellation snapshot.
    const { data: cancelledExport, error: cancelledExportError } = await db.from("editor_video_exports").select(exportFields)
      .eq("id", exportId).eq("project_id", projectId).eq("user_id", userId).maybeSingle();
    if (cancelledExportError) throw cancelledExportError;
    if (!cancelledExport) return reply({ error: "Editor export not found." }, 404);
    const cancelledRow = cancelledExport as EditorExportRow;

    try {
      if (cancelledRow.render_id?.startsWith("hyperframes:")) {
        await stopHyperframesLambdaRender(cancelledRow.render_id.slice("hyperframes:".length));
      } else if (cancelledRow.render_id?.startsWith("compositor:") && cancelledRow.output_bucket) {
        const attemptId = cancelledRow.render_id.slice("compositor:".length);
        const region = process.env.EDITOR_COMPOSITOR_AWS_REGION || process.env.AWS_REGION || process.env.REMOTION_AWS_REGION;
        const storage = clipStorage(region);
        const cancellationKey = `editor-render-work/${userId}/${projectId}/${exportId}/${attemptId}/cancel.json`;
        try {
          await storage.client.send(new PutObjectCommand({
            Bucket: cancelledRow.output_bucket,
            Key: cancellationKey,
            Body: JSON.stringify({ cancelledAt: new Date().toISOString() }),
            ContentType: "application/json",
          }));
          await storage.client.send(new DeleteObjectCommand({
            Bucket: cancelledRow.output_bucket,
            Key: `editor-exports/${userId}/${exportId}.mp4`,
          })).catch((error) => console.error("Could not remove a cancelled compositor output:", error));
        } finally {
          storage.client.destroy();
        }
      } else if (cancelledRow.render_id && cancelledRow.output_bucket) {
        await cancelEditorProjectRender(cancelledRow.render_id, cancelledRow.output_bucket);
      }
    } catch (error) {
      console.error("Could not stop the active editor render after cancellation:", error);
    }

    try {
      await inngest.send({
        id: `editor-export-cancel-${exportId}`,
        name: "editor/video-export.cancelled",
        data: { exportId, projectId, userId },
      });
    } catch (error) {
      console.error("Could not deliver the editor export cancellation event:", error);
    }

    if (cancelledRow.output_bucket && cancelledRow.output_key) {
      if (cancelledRow.output_bucket.startsWith("supabase:")) {
        await db.storage.from(cancelledRow.output_bucket.slice("supabase:".length)).remove([cancelledRow.output_key]).catch((error) => console.error("Could not remove cancelled editor export output:", error));
      } else {
        const storage = clipStorage();
        try {
          await storage.client.send(new DeleteObjectCommand({ Bucket: cancelledRow.output_bucket, Key: cancelledRow.output_key })).catch((error) => console.error("Could not remove cancelled editor export output:", error));
        } finally {
          storage.client.destroy();
        }
      }
    }

    const { data: current, error: currentError } = await db.from("editor_video_exports").select(exportFields)
      .eq("id", exportId).eq("project_id", projectId).eq("user_id", userId).single();
    if (currentError) throw currentError;
    return responseForExport(db, current as EditorExportRow);
  } catch (error) {
    console.error("Could not cancel editor video export:", error);
    return reply({ error: "Could not cancel this export. Check its status and try again." }, 503);
  }
}
