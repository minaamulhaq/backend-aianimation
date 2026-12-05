import { auth } from "@clerk/nextjs/server";
import { DeleteObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { NextRequest, NextResponse } from "next/server";
import { clipStorage } from "@/lib/clipping/server";
import { cancelEditorProjectRender } from "@/lib/remotion/lambda";
import { stopHyperframesLambdaRender } from "@/lib/hyperframes/lambda-render";
import { inngest } from "@/lib/inngest/client";
import { studioDatabase } from "@/lib/supabase/admin";
import { workerDatabase } from "@/lib/supabase/worker";

const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (request.headers.get("origin") !== new URL(request.url).origin) return reply({ error: "Invalid request origin." }, 403);
  const { userId } = await auth();
  if (!userId) return reply({ error: "Please sign in to delete this project." }, 401);
  const { id: projectId } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(projectId)) return reply({ error: "Invalid editor project." }, 400);

  try {
    const db = await studioDatabase();
    const { data: project, error: projectError } = await db.from("editor_projects").select("id,document")
      .eq("id", projectId).eq("user_id", userId).maybeSingle();
    if (projectError) throw projectError;
    if (!project) return reply({ error: "Editor project not found." }, 404);

    const [mediaResult, exportResult] = await Promise.all([
      db.from("media").select("storage_key,thumbnail_key,contact_sheet_key").eq("project_id", projectId).eq("user_id", userId),
      db.from("editor_video_exports").select("id,status,render_id,output_bucket,output_key").eq("project_id", projectId).eq("user_id", userId),
    ]);
    if (mediaResult.error || exportResult.error) throw mediaResult.error || exportResult.error;

    const workerDb = workerDatabase();
    for (const exportRow of exportResult.data ?? []) {
      if (exportRow.status !== "queued" && exportRow.status !== "rendering") continue;
      const { data: cancelled, error: cancellationError } = await workerDb.rpc("cancel_editor_video_export", { target_export_id: exportRow.id });
      if (cancellationError) throw cancellationError;
      if (!cancelled) continue;

      try {
        if (exportRow.render_id?.startsWith("hyperframes:")) {
          await stopHyperframesLambdaRender(exportRow.render_id.slice("hyperframes:".length));
        } else if (exportRow.render_id?.startsWith("compositor:") && exportRow.output_bucket) {
          const region = process.env.EDITOR_COMPOSITOR_AWS_REGION || process.env.AWS_REGION || process.env.REMOTION_AWS_REGION;
          const storage = clipStorage(region);
          try {
            const attemptId = exportRow.render_id.slice("compositor:".length);
            const key = `editor-render-work/${userId}/${projectId}/${exportRow.id}/${attemptId}/cancel.json`;
            await storage.client.send(new PutObjectCommand({ Bucket: exportRow.output_bucket, Key: key, Body: JSON.stringify({ cancelledAt: new Date().toISOString() }), ContentType: "application/json" }));
          } finally { storage.client.destroy(); }
        } else if (exportRow.render_id && exportRow.output_bucket) {
          await cancelEditorProjectRender(exportRow.render_id, exportRow.output_bucket);
        }
      } catch (error) {
        console.error("Could not stop an editor render during project deletion:", error);
      }
      await inngest.send({
        id: `editor-export-cancel-${exportRow.id}`,
        name: "editor/video-export.cancelled",
        data: { exportId: exportRow.id, projectId, userId },
      }).catch((error) => console.error("Could not deliver an editor export cancellation during project deletion:", error));
    }

    const document = project.document && typeof project.document === "object" ? project.document as { assets?: Array<{ key?: unknown }>; fonts?: Array<{ key?: unknown }> } : {};
    const mediaPrefix = `editor/${userId}/${projectId}/`;
    const fontPrefix = `editor-fonts/${userId}/${projectId}/`;
    const keys = new Set<string>();
    for (const media of mediaResult.data ?? []) {
      for (const key of [media.storage_key, media.thumbnail_key, media.contact_sheet_key]) {
        if (key && key.startsWith(mediaPrefix)) keys.add(key);
      }
    }
    for (const asset of document.assets ?? []) if (typeof asset.key === "string" && asset.key.startsWith(mediaPrefix)) keys.add(asset.key);
    for (const font of document.fonts ?? []) if (typeof font.key === "string" && font.key.startsWith(fontPrefix)) keys.add(font.key);

    for (const exportRow of exportResult.data ?? []) {
      if (exportRow.output_bucket?.startsWith("supabase:")) {
        const bucket = exportRow.output_bucket.slice("supabase:".length);
        if (exportRow.output_key) {
          const { error } = await db.storage.from(bucket).remove([exportRow.output_key]);
          if (error) throw error;
        }
      } else if (exportRow.output_bucket && exportRow.output_key) {
        keys.add(`${exportRow.output_bucket}\n${exportRow.output_key}`);
      }
    }

    const storage = clipStorage();
    try {
      for (const key of keys) {
        const separator = key.indexOf("\n");
        const bucket = separator >= 0 ? key.slice(0, separator) : storage.bucket;
        const objectKey = separator >= 0 ? key.slice(separator + 1) : key;
        await storage.client.send(new DeleteObjectCommand({ Bucket: bucket, Key: objectKey }));
      }
    } finally { storage.client.destroy(); }

    const { data: deleted, error: deleteError } = await db.from("editor_projects").delete()
      .eq("id", projectId).eq("user_id", userId).select("id").maybeSingle();
    if (deleteError) throw deleteError;
    if (!deleted) return reply({ error: "Editor project was already deleted." }, 404);
    return reply({ deleted: true, projectId });
  } catch (error) {
    console.error("DELETE /api/editor/projects/[id]/delete failed:", error);
    return reply({ error: "Project could not be fully deleted. Try again; its media and export cleanup is safe to retry." }, 500);
  }
}
