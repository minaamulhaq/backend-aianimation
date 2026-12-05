import "server-only";

import { createHash, randomUUID } from "node:crypto";
import { GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { clipStorage } from "@/lib/clipping/server";
import { normalizeEditorDocument, referencedEditorMediaIds, truncateEditorDocument } from "@/lib/editor/document";
import { inngest } from "@/lib/inngest/client";
import { studioDatabase } from "@/lib/supabase/admin";
import { workerDatabase } from "@/lib/supabase/worker";
import type { Database } from "@/lib/supabase/database.types";

export const editorExportFields = "id,project_id,status,progress,render_id,output_bucket,output_key,error,source_updated_at,created_at,updated_at,credit_cost,credit_status";
export type EditorExportRow = Pick<Database["public"]["Tables"]["editor_video_exports"]["Row"],
  "id" | "project_id" | "status" | "progress" | "render_id" | "output_bucket" | "output_key" | "error" | "source_updated_at" | "created_at" | "updated_at" | "credit_cost" | "credit_status">;

export class EditorExportServiceError extends Error {
  constructor(message: string, readonly code: string, readonly status: number, readonly details?: Record<string, number>) {
    super(message);
    this.name = "EditorExportServiceError";
  }
}

export async function queueEditorExport({ userId, projectId, expectedUpdatedAt }: {
  userId: string;
  projectId: string;
  expectedUpdatedAt?: string;
}): Promise<{ export: EditorExportRow; httpStatus: number }> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(projectId)) {
    throw new EditorExportServiceError("Invalid editor project.", "INVALID_PROJECT", 400);
  }
  if (expectedUpdatedAt !== undefined && (!expectedUpdatedAt || !Number.isFinite(Date.parse(expectedUpdatedAt)))) {
    throw new EditorExportServiceError("Save the project before exporting.", "PROJECT_NOT_SAVED", 400);
  }

  const db = await studioDatabase();
  const { data: project, error: projectError } = await db.from("editor_projects").select("id,title,document,updated_at")
    .eq("id", projectId).eq("user_id", userId).maybeSingle();
  if (projectError) throw projectError;
  if (!project) throw new EditorExportServiceError("Editor project not found.", "PROJECT_NOT_FOUND", 404);
  if (expectedUpdatedAt && project.updated_at !== expectedUpdatedAt) {
    throw new EditorExportServiceError("The project changed while preparing export. Save or reload it, then try again.", "PROJECT_REVISION_CHANGED", 409);
  }

  const savedDocument = normalizeEditorDocument(project.document);
  if (!savedDocument.clips.length) throw new EditorExportServiceError("Add at least one clip to the timeline before exporting.", "NO_VIDEO_CLIPS", 400);
  const timelineEndFrame = Math.max(
    1,
    ...savedDocument.clips.map((clip) => clip.startFrame + clip.durationInFrames),
    ...savedDocument.overlays.map((overlay) => overlay.startFrame + overlay.durationInFrames),
  );
  const durationInFrames = Math.min(timelineEndFrame, 70 * savedDocument.frame.fps);
  const document = truncateEditorDocument(savedDocument, durationInFrames);
  if (!document.clips.length) throw new EditorExportServiceError("There are no video clips in the first 70 seconds to export.", "NO_VIDEO_IN_EXPORT_RANGE", 400);
  const assetIds = referencedEditorMediaIds(document);
  if (!assetIds.length) throw new EditorExportServiceError("This timeline has no saved media assets to render.", "NO_MEDIA_ASSETS", 409);
  if (assetIds.length > 100) throw new EditorExportServiceError("This export uses too many media assets. Remove some clips or image elements and try again.", "TOO_MANY_MEDIA_ASSETS", 413);

  const { data: mediaRows, error: mediaError } = await db.from("media").select("id,storage_key")
    .eq("user_id", userId).eq("project_id", projectId).in("id", assetIds);
  if (mediaError) throw mediaError;
  const keys = new Map((mediaRows ?? []).map((media) => [media.id, media.storage_key]));
  const usedAssets = document.assets.filter((asset) => assetIds.includes(asset.id));
  if (usedAssets.length !== assetIds.length) throw new EditorExportServiceError("A timeline clip or image element references missing media.", "MISSING_MEDIA", 409);
  const invalidAsset = usedAssets.find((asset) => {
    const storageKey = keys.get(asset.id);
    return !storageKey || storageKey !== asset.key || !storageKey.startsWith(`editor/${userId}/${projectId}/${asset.id}/`);
  });
  if (invalidAsset) throw new EditorExportServiceError(`Media ${invalidAsset.name} is missing or does not belong to this project.`, "INVALID_MEDIA_OWNER", 409);

  const snapshotMedia = usedAssets.map((asset) => ({ id: asset.id, storageKey: keys.get(asset.id)! }));
  const snapshot = JSON.parse(JSON.stringify({ title: project.title, document, media: snapshotMedia, durationInFrames }));
  const snapshotHash = createHash("sha256").update(JSON.stringify({ snapshot, sourceUpdatedAt: project.updated_at })).digest("hex");
  const { data: prior, error: priorError } = await db.from("editor_video_exports").select(editorExportFields)
    .eq("project_id", projectId).eq("user_id", userId).eq("snapshot_hash", snapshotHash)
    .in("status", ["queued", "rendering", "completed"]).order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (priorError) throw priorError;
  if (prior) return { export: prior as EditorExportRow, httpStatus: prior.status === "queued" || prior.status === "rendering" ? 202 : 200 };

  const workerDb = workerDatabase();
  const requestedExportId = randomUUID();
  const reserved = await workerDb.rpc("reserve_editor_video_export", {
    requested_export_id: requestedExportId,
    target_project_id: projectId,
    target_user_id: userId,
    target_snapshot_hash: snapshotHash,
    target_snapshot: snapshot as Database["public"]["Tables"]["editor_video_exports"]["Insert"]["snapshot"],
    target_source_updated_at: project.updated_at,
  }).single();
  if (reserved.error) {
    const error = reserved.error as { code?: string; message?: string };
    if (error.code === "P0001" && error.message?.startsWith("insufficient_credits:")) {
      const availableCredits = Number(error.message.slice("insufficient_credits:".length)) || 0;
      throw new EditorExportServiceError(`Insufficient balance. This export needs 100 credits; your balance is ${availableCredits}.`, "INSUFFICIENT_CREDITS", 402, { requiredCredits: 100, availableCredits });
    }
    if (error.code === "40001" || error.message?.includes("export_project_revision_changed")) {
      throw new EditorExportServiceError("The project changed while preparing the export. Save it and try again.", "PROJECT_REVISION_CHANGED", 409);
    }
    throw reserved.error;
  }
  if (!reserved.data) throw new Error("Could not reserve credits for this editor export.");
  const exportRow = reserved.data as EditorExportRow;
  if (exportRow.id !== requestedExportId) {
    return { export: exportRow, httpStatus: exportRow.status === "queued" || exportRow.status === "rendering" ? 202 : 200 };
  }
  try {
    await inngest.send({ id: `editor-export-${exportRow.id}`, name: "editor/video-export.requested", data: { exportId: exportRow.id, projectId, userId } });
  } catch {
    const { error: refundError } = await workerDb.rpc("refund_editor_video_export", {
      target_export_id: exportRow.id,
      failure_message: "The export queue was unavailable. Start a new export to retry.",
    });
    if (refundError) console.error("Could not refund credits after editor export queue failure:", refundError);
    throw new EditorExportServiceError("Could not start the editor export because the render queue is unavailable. Please try again.", "QUEUE_UNAVAILABLE", 503);
  }
  return { export: exportRow, httpStatus: 202 };
}

export async function getEditorExportStatus({ userId, projectId, exportId }: {
  userId: string;
  projectId: string;
  exportId?: string;
}): Promise<{ export: EditorExportRow | null; downloadUrl: string | null }> {
  const db = await studioDatabase();
  const { data: project, error: projectError } = await db.from("editor_projects").select("id")
    .eq("id", projectId).eq("user_id", userId).maybeSingle();
  if (projectError) throw projectError;
  if (!project) throw new EditorExportServiceError("Editor project not found.", "PROJECT_NOT_FOUND", 404);
  let query = db.from("editor_video_exports").select(editorExportFields).eq("project_id", projectId).eq("user_id", userId);
  const found = exportId ? await query.eq("id", exportId).maybeSingle() : await query.order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (found.error) throw found.error;
  const exportRow = found.data as EditorExportRow | null;
  if (!exportRow) return { export: null, downloadUrl: null };
  if (exportRow.status !== "completed" || !exportRow.output_bucket || !exportRow.output_key) return { export: exportRow, downloadUrl: null };

  if (exportRow.output_bucket.startsWith("supabase:")) {
    const signed = await db.storage.from(exportRow.output_bucket.slice("supabase:".length)).createSignedUrl(exportRow.output_key, 900);
    if (signed.error) throw signed.error;
    return { export: exportRow, downloadUrl: signed.data.signedUrl };
  }
  const storage = clipStorage();
  try {
    const downloadUrl = await getSignedUrl(storage.client, new GetObjectCommand({ Bucket: exportRow.output_bucket, Key: exportRow.output_key }), { expiresIn: 900 });
    return { export: exportRow, downloadUrl };
  } finally {
    storage.client.destroy();
  }
}
