import "server-only";

import { GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { SupabaseClient } from "@supabase/supabase-js";
import { studioDatabase } from "@/lib/supabase/admin";
import { clipStorage } from "@/lib/clipping/server";
import { getMcpProject } from "@/lib/agent/mcp";
import type { Database } from "@/lib/supabase/database.types";
import type { Media } from "@/types/project";
type MediaRow = Database["public"]["Tables"]["media"]["Row"];

export type McpMedia = Media & { storageKey: string; contactSheetKey: string | null; contentType: string; projectId: string };

async function signMediaRow(row: MediaRow, client: ReturnType<typeof clipStorage>["client"], bucket: string): Promise<McpMedia> {
  const [url, thumbnailUrl, contactSheetUrl] = await Promise.all([
    getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: row.storage_key }), { expiresIn: 3600 }),
    row.thumbnail_key ? getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: row.thumbnail_key }), { expiresIn: 3600 }) : Promise.resolve(null),
    row.contact_sheet_key ? getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: row.contact_sheet_key }), { expiresIn: 3600 }) : Promise.resolve(null),
  ]);
  return {
    id: row.id, kind: row.kind as Media["kind"], name: row.name, url,
    thumbnailUrl: thumbnailUrl ?? contactSheetUrl, contactSheetUrl, width: row.width, height: row.height,
    durationSec: row.duration_sec, sizeBytes: row.size_bytes, transcript: row.transcript as Media["transcript"],
    transcriptStatus: row.transcript_status as Media["transcriptStatus"], contactSheetStatus: row.contact_sheet_status as Media["contactSheetStatus"],
    createdAt: row.created_at, storageKey: row.storage_key, contactSheetKey: row.contact_sheet_key,
    contentType: row.content_type, projectId: row.project_id,
  };
}

export async function listMcpMedia(userId: string, projectId?: string): Promise<{ projectId: string; media: McpMedia[] }> {
  const project = await getMcpProject(userId, projectId);
  const supabase = await studioDatabase() as unknown as SupabaseClient;
  const { data, error } = await supabase.from("media").select("*")
    .eq("user_id", userId).eq("project_id", project.id).order("created_at", { ascending: true }).limit(500);
  if (error) throw error;
  const { bucket, client } = clipStorage();
  const media = await Promise.all((data ?? []).map((row) => signMediaRow(row as MediaRow, client, bucket)));
  return { projectId: project.id, media };
}

export async function getMcpMedia(userId: string, projectId: string | undefined, mediaId: string) {
  const project = await getMcpProject(userId, projectId);
  const supabase = await studioDatabase() as unknown as SupabaseClient;
  const { data, error } = await supabase.from("media").select("*")
    .eq("id", mediaId).eq("user_id", userId).eq("project_id", project.id).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("Media not found in this project. Call list_media and use a returned ID.");
  const { bucket, client } = clipStorage();
  return signMediaRow(data as MediaRow, client, bucket);
}

export async function getMcpMediaForProjectAssets(userId: string, projectId: string, mediaIds: string[]) {
  const uniqueIds = [...new Set(mediaIds)].slice(0, 500);
  if (!uniqueIds.length) return [];
  const project = await getMcpProject(userId, projectId);
  const supabase = await studioDatabase() as unknown as SupabaseClient;
  const { data, error } = await supabase.from("media").select("*")
    .eq("user_id", userId).eq("project_id", project.id).in("id", uniqueIds);
  if (error) throw error;
  const { bucket, client } = clipStorage();
  return Promise.all((data ?? []).map((row) => signMediaRow(row as MediaRow, client, bucket)));
}

export async function getMcpContactSheetBytes(userId: string, projectId: string | undefined, mediaId: string) {
  const item = await getMcpMedia(userId, projectId, mediaId);
  if (!item.contactSheetUrl) return null;
  const { bucket, client } = clipStorage();
  if (!item.contactSheetKey) return null;
  const response = await client.send(new GetObjectCommand({ Bucket: bucket, Key: item.contactSheetKey }));
  if (!response.Body) return null;
  return { data: Buffer.from(await response.Body.transformToByteArray()).toString("base64"), item };
}

export async function getMcpMediaPreviewBytes(userId: string, projectId: string | undefined, mediaId: string) {
  const item = await getMcpMedia(userId, projectId, mediaId);
  const key = item.contactSheetKey ?? (item.kind === "image" && item.sizeBytes <= 2 * 1024 * 1024 ? item.storageKey : null);
  if (!key) return null;
  const { bucket, client } = clipStorage();
  const response = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  if (!response.Body) return null;
  const bytes = Buffer.from(await response.Body.transformToByteArray());
  if (!bytes.length || bytes.length > 2 * 1024 * 1024) return null;
  return { data: bytes.toString("base64"), mimeType: item.contactSheetKey ? "image/jpeg" : item.contentType };
}
