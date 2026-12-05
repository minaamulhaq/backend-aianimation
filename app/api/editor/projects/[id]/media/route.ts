import { randomUUID } from "node:crypto";
import { auth } from "@clerk/nextjs/server";
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { NextRequest, NextResponse } from "next/server";
import { normalizeEditorDocument, removeMediaFromEditorDocument } from "@/lib/editor/document";
import { clipStorage } from "@/lib/clipping/server";
import { studioDatabase } from "@/lib/supabase/admin";
import type { SupabaseClient } from "@supabase/supabase-js";
import { inngest } from "@/lib/inngest/client";
import { z } from "zod";

const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
const maxBytes = 500 * 1024 * 1024;
const maxRequestBytes = 8 * 1024 * 1024;
const allowedTypes = new Set([
  "video/mp4", "video/quicktime", "video/webm", "video/x-m4v",
  "audio/mpeg", "audio/mp3", "audio/mp4", "audio/aac", "audio/wav", "audio/x-wav", "audio/ogg", "audio/webm",
  "image/jpeg", "image/png", "image/webp", "image/gif",
]);
const maxBytesFor = (contentType: string) => contentType.startsWith("image/") ? 40 * 1024 * 1024 : maxBytes;
const timedTranscript = z.array(z.object({
  start: z.number().finite().min(0).max(7200),
  end: z.number().finite().positive().max(7200),
  word: z.string().trim().min(1).max(200),
}).refine((item) => item.end >= item.start)).min(1).max(20_000);

async function ownedProject(id: string, userId: string) {
  const supabase = await studioDatabase();
  const { data, error } = await supabase.from("editor_projects").select("id,document,updated_at").eq("id", id).eq("user_id", userId).maybeSingle();
  if (error) throw error;
  return data;
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { userId } = await auth();
  if (!userId) return reply({ error: "Please sign in to continue." }, 401);
  const { id } = await params;
  if (request.nextUrl.searchParams.get("list") === "1") {
    let closeStorage: (() => void) | undefined;
    try {
      const project = await ownedProject(id, userId);
      if (!project) return reply({ error: "Editor project not found." }, 404);
      const document = normalizeEditorDocument(project.document);
      const supabase = await studioDatabase();
      const draftQuery = await (supabase as unknown as SupabaseClient).from("editor_agent_drafts")
        .select("base_updated_at,proposed_document").eq("user_id", userId).eq("project_id", id).eq("status", "pending").maybeSingle();
      if (draftQuery.error && !["PGRST205", "42P01"].includes(draftQuery.error.code ?? "")) throw draftQuery.error;
      const draftDocument = draftQuery.data?.base_updated_at === project.updated_at
        ? normalizeEditorDocument(draftQuery.data.proposed_document)
        : null;
      const assetById = new Map(document.assets.map((asset) => [asset.id, asset]));
      for (const asset of draftDocument?.assets ?? []) assetById.set(asset.id, asset);
      const visibleAssets = [...assetById.values()];
      const { data: mediaRows, error: mediaError } = await supabase.from("media")
        .select("id,transcript_status").eq("user_id", userId).eq("project_id", id);
      if (mediaError) throw mediaError;
      const transcriptStatusById = new Map((mediaRows ?? []).map((media) => [media.id, media.transcript_status]));
      const { bucket, client } = clipStorage();
      closeStorage = () => client.destroy();
      const assets = await Promise.all(visibleAssets.map(async (asset) => {
        if (!asset.key.startsWith(`editor/${userId}/${id}/${asset.id}/`)) throw new Error("An editor media asset does not belong to this project.");
        return {
          ...asset,
          transcriptStatus: transcriptStatusById.get(asset.id) ?? "not_requested",
          previewUrl: await getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: asset.key }), { expiresIn: 3600 }),
        };
      }));
      return reply({ assets });
    } catch (error) {
      console.error("GET editor project media list failed:", error);
      return reply({ error: "Project media could not be refreshed." }, 500);
    } finally {
      closeStorage?.();
    }
  }
  const mediaId = request.nextUrl.searchParams.get("mediaId") ?? "";
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(mediaId)) return reply({ error: "Invalid media ID." }, 400);
  try {
    const project = await ownedProject(id, userId);
    if (!project) return reply({ error: "Editor project not found." }, 404);
    const supabase = await studioDatabase();
    const { data, error } = await supabase.from("media").select("id,kind,transcript,transcript_status,transcript_error,duration_sec")
      .eq("id", mediaId).eq("project_id", id).eq("user_id", userId).maybeSingle();
    if (error) throw error;
    if (!data) return reply({ error: "Media not found in this project." }, 404);
    return reply({ mediaId, kind: data.kind, status: data.transcript_status, transcript: data.transcript, error: data.transcript_error, durationSeconds: data.duration_sec });
  } catch (error) {
    console.error("GET editor media transcript failed:", error);
    return reply({ error: "The media transcript could not be loaded." }, 500);
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { userId } = await auth();
  if (!userId) return reply({ error: "Please sign in to continue." }, 401);
  const { id } = await params;
  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentLength > maxRequestBytes) return reply({ error: "This media request is too large." }, 413);
  const rawBody = await request.text().catch(() => "");
  if (new TextEncoder().encode(rawBody).byteLength > maxRequestBytes) return reply({ error: "This media request is too large." }, 413);
  const body = (() => { try { return JSON.parse(rawBody); } catch { return null; } })();
  if (!body || typeof body !== "object" || Array.isArray(body) || !["sign", "complete", "transcribe", "save-transcript"].includes(String(body.action))) return reply({ error: "Invalid media request." }, 400);

  let closeStorage: (() => void) | undefined;
  try {
    const project = await ownedProject(id, userId);
    if (!project) return reply({ error: "Editor project not found." }, 404);
    if (body.action === "save-transcript") {
      const mediaId = typeof body.mediaId === "string" ? body.mediaId : "";
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(mediaId)) return reply({ error: "Invalid media ID." }, 400);
      const parsedTranscript = timedTranscript.safeParse(body.transcript);
      if (!parsedTranscript.success) return reply({ error: "Transcript must contain up to 20,000 timed words." }, 400);
      const supabase = await studioDatabase();
      const { data: media, error } = await supabase.from("media").select("id,kind,duration_sec,transcript_status")
        .eq("id", mediaId).eq("project_id", id).eq("user_id", userId).maybeSingle();
      if (error) throw error;
      if (!media) return reply({ error: "Media not found in this project." }, 404);
      if (media.kind !== "video" && media.kind !== "audio") return reply({ error: "Transcripts can only be attached to video or audio media." }, 400);
      if (media.duration_sec !== null && parsedTranscript.data.some((word) => word.end > Number(media.duration_sec) + 1)) return reply({ error: "Transcript timing exceeds the media duration." }, 400);
      const { data: updated, error: updateError } = await (supabase as unknown as SupabaseClient).from("media")
        .update({ transcript: JSON.parse(JSON.stringify(parsedTranscript.data)), transcript_status: "ready", transcript_error: null, updated_at: new Date().toISOString() })
        .eq("id", mediaId).eq("project_id", id).eq("user_id", userId).eq("transcript_status", media.transcript_status).select("id").maybeSingle();
      if (updateError) throw updateError;
      if (!updated) return reply({ error: "The transcript changed while this file was being imported. Reload its transcript status and try again." }, 409);
      return reply({ mediaId, status: "ready", wordCount: parsedTranscript.data.length, source: "user" });
    }
    if (body.action === "transcribe") {
      const mediaId = typeof body.mediaId === "string" ? body.mediaId : "";
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(mediaId)) return reply({ error: "Invalid media ID." }, 400);
      const supabase = await studioDatabase();
      const { data: media, error } = await supabase.from("media").select("id,user_id,project_id,kind,transcript_status,transcript")
        .eq("id", mediaId).eq("user_id", userId).eq("project_id", id).maybeSingle();
      if (error) throw error;
      if (!media) return reply({ error: "Media not found in this project." }, 404);
      if (media.kind !== "video" && media.kind !== "audio") return reply({ error: "Only video or audio media can be transcribed." }, 400);
      if (media.transcript_status === "ready" && media.transcript) return reply({ status: "ready", transcript: media.transcript });
      if (media.transcript_status === "queued" || media.transcript_status === "processing") return reply({ status: media.transcript_status }, 202);
      const requestId = randomUUID();
      const { data: queued, error: queueError } = await supabase.from("media").update({ transcript_status: "queued", transcript_error: null, updated_at: new Date().toISOString() })
        .eq("id", mediaId).eq("user_id", userId).eq("project_id", id).eq("transcript_status", media.transcript_status).select("id").maybeSingle();
      if (queueError) throw queueError;
      if (!queued) return reply({ status: "queued" }, 202);
      try {
        await inngest.send({ id: `editor-transcript-${requestId}`, name: "editor/transcript.requested", data: { mediaId, projectId: id, userId, requestId } });
      } catch (error) {
        await supabase.from("media").update({ transcript_status: "failed", transcript_error: "The transcription job could not be queued.", updated_at: new Date().toISOString() })
          .eq("id", mediaId).eq("user_id", userId).eq("project_id", id).eq("transcript_status", "queued");
        throw error;
      }
      return reply({ status: "queued" }, 202);
    }
    const { bucket, client } = clipStorage();
    closeStorage = () => client.destroy();
    if (body.action === "sign") {
      const name = typeof body.name === "string" ? body.name.trim().replace(/[\\/]/g, "_").slice(0, 180) : "";
      const contentType = typeof body.contentType === "string" ? body.contentType : "";
      const size = typeof body.size === "number" ? body.size : 0;
      if (!name || !allowedTypes.has(contentType) || size < 1 || size > maxBytesFor(contentType)) return reply({ error: "Choose a supported video, audio, or image file within the upload size limit." }, 400);
      const assetId = randomUUID();
      const key = `editor/${userId}/${id}/${assetId}/${name}`;
      const uploadUrl = await getSignedUrl(client, new PutObjectCommand({ Bucket: bucket, Key: key, ContentType: contentType, ContentLength: size }), { expiresIn: 900 });
      return reply({ assetId, key, uploadUrl, maxBytes });
    }

    const key = typeof body.key === "string" ? body.key : "";
    const name = typeof body.name === "string" ? body.name : "Video";
    const contentType = typeof body.contentType === "string" ? body.contentType : "";
    const size = typeof body.size === "number" ? body.size : 0;
    const durationInFrames = typeof body.durationInFrames === "number" ? Math.floor(body.durationInFrames) : 0;
    const width = typeof body.width === "number" ? Math.floor(body.width) : undefined;
    const height = typeof body.height === "number" ? Math.floor(body.height) : undefined;
    const thumbnailDataUrl = typeof body.thumbnailDataUrl === "string" && body.thumbnailDataUrl.startsWith("data:image/jpeg;base64,") && body.thumbnailDataUrl.length <= 180_000 ? body.thumbnailDataUrl : undefined;
    const contactSheetMatch = typeof body.contactSheetDataUrl === "string"
      ? body.contactSheetDataUrl.match(/^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/)
      : null;
    const contactSheetBytes = contactSheetMatch && body.contactSheetDataUrl.length <= 2_000_000
      ? Buffer.from(contactSheetMatch[1], "base64")
      : null;
    const assetId = typeof body.assetId === "string" ? body.assetId : "";
    if (!key.startsWith(`editor/${userId}/${id}/${assetId}/`) || !assetId || !allowedTypes.has(contentType) || size < 1 || size > maxBytesFor(contentType) || durationInFrames < 1 || durationInFrames > 30 * 60 * 60 * 60) return reply({ error: "Uploaded media details are invalid." }, 400);

    const head = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    if (!head.ContentLength || head.ContentLength > maxBytes || head.ContentLength !== size || (head.ContentType && head.ContentType !== contentType)) return reply({ error: "The uploaded video could not be verified." }, 400);
    if (contactSheetBytes && (contactSheetBytes.length < 3 || contactSheetBytes[0] !== 0xff || contactSheetBytes[1] !== 0xd8 || contactSheetBytes[2] !== 0xff)) return reply({ error: "The generated contact sheet is not a valid JPEG." }, 400);
    const document = normalizeEditorDocument(project.document);
    if (document.assets.some((asset) => asset.id === assetId)) return reply({ error: "This video is already in the project." }, 409);
    const supabase = await studioDatabase();
    const { data: existingMedia, error: existingMediaError } = await supabase.from("media").select("id,user_id,project_id,storage_key,contact_sheet_key,transcript_status,transcript")
      .eq("id", assetId).maybeSingle();
    if (existingMediaError) throw existingMediaError;
    if (existingMedia && (existingMedia.user_id !== userId || existingMedia.project_id !== id || existingMedia.storage_key !== key)) return reply({ error: "This media ID already belongs to another project." }, 409);
    const contactSheetKey = contactSheetBytes ? `${key.slice(0, key.lastIndexOf("/"))}/contact-sheet.jpg` : existingMedia?.contact_sheet_key ?? null;
    if (contactSheetBytes) {
      await client.send(new PutObjectCommand({ Bucket: bucket, Key: contactSheetKey!, Body: contactSheetBytes, ContentType: "image/jpeg", ContentLength: contactSheetBytes.length }));
    }
    const asset = { id: assetId, name, key, contentType, size, durationInFrames, width, height, thumbnailDataUrl, createdAt: new Date().toISOString() };
    const clip = contentType.startsWith("video/") ? {
      id: randomUUID(), assetId, trackId: "video-1",
      startFrame: document.clips.filter((item) => item.trackId.startsWith("video-")).reduce((end, item) => Math.max(end, item.startFrame + item.durationInFrames), 0),
      trimStartFrame: 0, durationInFrames,
    } : undefined;
    // The client commits this verified asset through the same revision-checked
    // autosave path as timeline and overlay edits. This avoids a second writer
    // replacing a newer document while a large upload was in progress.
    const currentTranscriptStatus = existingMedia?.transcript_status ?? "not_requested";
    const hasSavedTranscript = currentTranscriptStatus === "ready" && Boolean(existingMedia?.transcript);
    const queueTranscript = contentType.startsWith("video/") && !hasSavedTranscript && currentTranscriptStatus !== "queued" && currentTranscriptStatus !== "processing";
    let transcriptStatus = hasSavedTranscript ? "ready" : queueTranscript ? "queued" : currentTranscriptStatus;
    const mediaValues = {
      id: assetId,
      user_id: userId,
      project_id: id,
      kind: contentType.startsWith("image/") ? "image" : contentType.startsWith("audio/") ? "audio" : "video",
      name: name.slice(0, 200),
      storage_key: key,
      content_type: contentType,
      size_bytes: size,
      width: width ?? null,
      height: height ?? null,
      duration_sec: durationInFrames / document.frame.fps,
      transcript_status: transcriptStatus,
      contact_sheet_key: contactSheetKey,
      contact_sheet_status: contactSheetKey ? "ready" : "not_requested",
      updated_at: new Date().toISOString(),
    };
    const mediaWrite = existingMedia
      ? await (supabase as unknown as SupabaseClient).from("media").update(mediaValues).eq("id", assetId).eq("user_id", userId).eq("project_id", id)
      : await supabase.from("media").insert(mediaValues);
    if (mediaWrite.error) throw mediaWrite.error;
    if (queueTranscript) {
      const requestId = randomUUID();
      try {
        await inngest.send({ id: `editor-transcript-${requestId}`, name: "editor/transcript.requested", data: { mediaId: assetId, projectId: id, userId, requestId } });
      } catch (error) {
        transcriptStatus = "failed";
        console.error("Could not queue transcript for uploaded video:", error);
        await (supabase as unknown as SupabaseClient).from("media").update({ transcript_status: "failed", transcript_error: "The transcript could not be queued. Retry from the media library.", updated_at: new Date().toISOString() })
          .eq("id", assetId).eq("user_id", userId).eq("project_id", id).eq("transcript_status", "queued");
      }
    }
    const previewUrl = await getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn: 3600 });
    const contactSheetUrl = contactSheetKey ? await getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: contactSheetKey }), { expiresIn: 3600 }) : null;
    return reply({ asset: { ...asset, previewUrl, transcriptStatus }, contactSheetUrl, ...(clip ? { clip } : {}) });
  } catch (error) {
    console.error("POST /api/editor/projects/[id]/media failed:", error);
    return reply({ error: "Media upload could not be completed." }, 500);
  } finally {
    closeStorage?.();
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { userId } = await auth();
  if (!userId) return reply({ error: "Please sign in to continue." }, 401);
  const { id: projectId } = await params;
  const body = await request.json().catch(() => null);
  const mediaId = body && typeof body === "object" && !Array.isArray(body) && typeof body.mediaId === "string" ? body.mediaId : "";
  const expectedUpdatedAt = body && typeof body === "object" && !Array.isArray(body) && typeof body.expectedUpdatedAt === "string" ? body.expectedUpdatedAt : "";
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(mediaId)) return reply({ error: "Invalid media ID." }, 400);
  if (!expectedUpdatedAt || !Number.isFinite(Date.parse(expectedUpdatedAt))) return reply({ error: "The project version is missing. Save or reload the project before deleting media." }, 400);

  let projectUpdated = false;
  let updatedAt: string | undefined;
  let closeStorage: (() => void) | undefined;
  try {
    const supabase = await studioDatabase();
    const { data: project, error: projectError } = await supabase.from("editor_projects").select("id,document,updated_at")
      .eq("id", projectId).eq("user_id", userId).maybeSingle();
    if (projectError) throw projectError;
    if (!project) return reply({ error: "Editor project not found." }, 404);
    if (project.updated_at !== expectedUpdatedAt) return reply({ error: "This project changed in another session. Reload it before deleting media." }, 409);

    const { data: media, error: mediaError } = await supabase.from("media")
      .select("id,storage_key,thumbnail_key,contact_sheet_key")
      .eq("id", mediaId).eq("project_id", projectId).eq("user_id", userId).maybeSingle();
    if (mediaError) throw mediaError;
    const document = normalizeEditorDocument(project.document);
    if (!media) {
      if (document.assets.some((asset) => asset.id === mediaId)) return reply({ error: "Media record is missing while the project still references it." }, 409);
      return reply({ deleted: true, projectUpdated: false, updatedAt: project.updated_at });
    }

    const storagePrefix = `editor/${userId}/${projectId}/${mediaId}/`;
    const objectKeys = [media.storage_key, media.thumbnail_key, media.contact_sheet_key].filter((key): key is string => typeof key === "string");
    if (!media.storage_key.startsWith(storagePrefix) || objectKeys.some((key) => !key.startsWith(storagePrefix))) {
      return reply({ error: "This media has an invalid storage reference and cannot be deleted safely." }, 400);
    }

    const nextDocument = removeMediaFromEditorDocument(document, mediaId);
    updatedAt = project.updated_at;
    if (JSON.stringify(nextDocument) !== JSON.stringify(document)) {
      updatedAt = new Date(Math.max(Date.now(), Date.parse(project.updated_at) + 1)).toISOString();
      const { data: saved, error: saveError } = await (supabase as unknown as SupabaseClient).from("editor_projects")
        .update({ document: JSON.parse(JSON.stringify(nextDocument)), updated_at: updatedAt })
        .eq("id", projectId).eq("user_id", userId).eq("updated_at", project.updated_at)
        .select("updated_at").maybeSingle();
      if (saveError) throw saveError;
      if (!saved) return reply({ error: "This project changed while deleting media. Reload it and try again." }, 409);
      updatedAt = saved.updated_at;
      projectUpdated = true;
    }

    const { bucket, client } = clipStorage();
    closeStorage = () => client.destroy();
    await Promise.all(objectKeys.map((key) => client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }))));
    const { data: deleted, error: deleteError } = await (supabase as unknown as SupabaseClient).from("media").delete()
      .eq("id", mediaId).eq("project_id", projectId).eq("user_id", userId).select("id").maybeSingle();
    if (deleteError) throw deleteError;
    if (!deleted) throw new Error("Media record was not deleted after removing its stored files.");
    return reply({ deleted: true, projectUpdated, updatedAt });
  } catch (error) {
    console.error("DELETE editor project media failed:", error);
    return reply({ error: "Media could not be fully deleted. The video was removed from the project if its document update completed; retry deletion to finish storage cleanup.", projectUpdated, ...(updatedAt ? { updatedAt } : {}) }, 500);
  } finally {
    closeStorage?.();
  }
}
