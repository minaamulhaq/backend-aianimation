export const MOTION_MEDIA_MIME = "application/x-motion-media";

export type MotionMediaPayload = {
  id: string;
  kind: "video" | "image" | "audio";
  name: string;
  url: string;
  thumbnailUrl: string | null;
  width: number | null;
  height: number | null;
  durationSec: number | null;
};

export type MotionMediaDropTarget = { id: string; kind: "video" | "audio" };
export type MotionMediaDrop = { assetId: string; trackId?: string; startFrame: number; kind: MotionMediaPayload["kind"] };

/** Parse and validate the shared drag/drop contract used by the media library and timeline. */
export function parseMotionMediaPayload(raw: string): MotionMediaPayload | null {
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return null; }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const media = value as Record<string, unknown>;
  if (typeof media.id !== "string" || !media.id.trim() || typeof media.name !== "string" || !media.name.trim()) return null;
  if (media.kind !== "video" && media.kind !== "image" && media.kind !== "audio") return null;
  if (typeof media.url !== "string") return null;
  try {
    const url = new URL(media.url);
    if (url.protocol !== "https:" && url.protocol !== "blob:") return null;
  } catch { return null; }
  if (media.thumbnailUrl !== null && typeof media.thumbnailUrl !== "string") return null;
  for (const dimension of ["width", "height", "durationSec"] as const) {
    const item = media[dimension];
    if (item !== null && (typeof item !== "number" || !Number.isFinite(item) || item < 0)) return null;
  }
  return media as MotionMediaPayload;
}

/** Resolve the payload against media already attached to this editor project. */
export function resolveMotionMediaDrop(
  raw: string,
  assets: Array<{ id: string; contentType: string }>,
  target: MotionMediaDropTarget,
  startFrame: number,
): MotionMediaDrop | null {
  const media = parseMotionMediaPayload(raw);
  if (!media || !Number.isFinite(startFrame) || startFrame < 0) return null;
  const asset = assets.find((item) => item.id === media.id);
  if (!asset) return null;
  const kind = asset.contentType.startsWith("image/") ? "image" : asset.contentType.startsWith("audio/") ? "audio" : "video";
  if (kind !== media.kind || (kind !== "audio" && target.kind !== "video")) return null;
  const trackId = kind === "audio" ? target.kind === "audio" ? target.id : undefined : target.id;
  return { assetId: media.id, ...(trackId ? { trackId } : {}), startFrame, kind };
}
