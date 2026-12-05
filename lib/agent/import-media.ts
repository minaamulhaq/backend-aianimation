import "server-only";

import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { request as httpsRequest } from "node:https";
import { mkdtemp, open, rm } from "node:fs/promises";
import { createReadStream, createWriteStream } from "node:fs";
import { tmpdir } from "node:os";
import { basename, extname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { randomUUID } from "node:crypto";
import { studioDatabase } from "@/lib/supabase/admin";
import { clipStorage } from "@/lib/clipping/server";
import type { EditorAsset } from "@/lib/editor/document";
import { isPrivateAddress, parsePublicMediaUrl } from "@/lib/agent/url-safety";

const MAX_VIDEO_BYTES = 500 * 1024 * 1024;
const MAX_OTHER_BYTES = 40 * 1024 * 1024;
const MIME_EXTENSIONS: Record<string, string> = {
  "video/mp4": ".mp4", "video/webm": ".webm", "video/quicktime": ".mov",
  "audio/mpeg": ".mp3", "audio/mp4": ".m4a", "audio/wav": ".wav", "audio/x-wav": ".wav", "audio/ogg": ".ogg", "audio/webm": ".webm",
  "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "image/gif": ".gif",
};
const allowedMime = new Set(Object.keys(MIME_EXTENSIONS));

async function publicAddress(hostname: string) {
  if (isIP(hostname)) throw new Error("Use a public HTTPS hostname for media imports.");
  const addresses = await lookup(hostname, { all: true, verbatim: true });
  if (!addresses.length || addresses.some(({ address }) => isPrivateAddress(address))) throw new Error("This URL resolves to a non-public network and cannot be imported.");
  return addresses[0]!;
}

async function downloadToTemp(url: URL, depth = 0): Promise<{ path: string; mime: string; size: number }> {
  if (depth > 3) throw new Error("Media URLs may use at most three public HTTPS redirects.");
  parsePublicMediaUrl(url.toString());
  const address = await publicAddress(url.hostname);
  const response = await new Promise<{ status: number; headers: import("node:http").IncomingHttpHeaders; stream: import("node:stream").Readable }>((resolve, reject) => {
    const request = httpsRequest(url, { method: "GET", timeout: 20_000, lookup: (_hostname, _options, callback) => callback(null, address.address, address.family) }, (res) => {
      if ((res.statusCode ?? 500) >= 300 && (res.statusCode ?? 500) < 400 && res.headers.location) {
        res.resume();
        resolve({ status: res.statusCode!, headers: { location: new URL(res.headers.location, url).toString() }, stream: res });
        return;
      }
      resolve({ status: res.statusCode ?? 500, headers: res.headers, stream: res });
    });
    request.on("timeout", () => request.destroy(new Error("The media source took too long to respond.")));
    request.on("error", reject);
    request.end();
  });
  if (response.status >= 300 && response.status < 400 && typeof response.headers.location === "string") return downloadToTemp(new URL(response.headers.location), depth + 1);
  if (response.status !== 200) throw new Error(`The media source returned HTTP ${response.status}.`);
  const mime = String(response.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase();
  if (!allowedMime.has(mime)) throw new Error("The URL must point directly to an MP4/WebM/MOV video, MP3/WAV/M4A/OGG audio, or JPEG/PNG/WebP/GIF image. SVG and HTML are not accepted.");
  const maxBytes = mime.startsWith("video/") ? MAX_VIDEO_BYTES : MAX_OTHER_BYTES;
  const contentLength = Number(response.headers["content-length"] ?? 0);
  if (contentLength > maxBytes) throw new Error(`This file exceeds the ${mime.startsWith("video/") ? "500 MB" : "40 MB"} import limit.`);
  const tempRoot = await mkdtemp(join(tmpdir(), "studio-media-"));
  const path = join(tempRoot, `payload${MIME_EXTENSIONS[mime]}`);
  let received = 0;
  response.stream.on("data", (chunk: Buffer) => { received += chunk.length; if (received > maxBytes) response.stream.destroy(new Error("Media file exceeded its import size limit.")); });
  try {
    await pipeline(response.stream, createWriteStream(path, { flags: "wx" }));
    if (!received) throw new Error("The media source returned an empty file.");
    return { path, mime, size: received };
  } catch (error) {
    await rm(tempRoot, { recursive: true, force: true });
    throw error;
  }
}

async function validateMediaSignature(path: string, mime: string) {
  const handle = await open(path, "r");
  try {
    const header = Buffer.alloc(16);
    const { bytesRead } = await handle.read(header, 0, header.length, 0);
    const bytes = header.subarray(0, bytesRead);
    const valid = mime === "video/mp4" || mime === "video/quicktime"
      ? bytes.length >= 8 && bytes.toString("ascii", 4, 8) === "ftyp"
      : mime === "video/webm" ? bytes.length >= 4 && bytes.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))
      : mime === "audio/mpeg" ? (bytes.subarray(0, 3).toString("ascii") === "ID3" || (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1]! & 0xe0) === 0xe0))
      : mime === "audio/mp4" ? bytes.length >= 8 && bytes.toString("ascii", 4, 8) === "ftyp"
      : mime === "audio/wav" || mime === "audio/x-wav" ? bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WAVE"
      : mime === "audio/ogg" ? bytes.toString("ascii", 0, 4) === "OggS"
      : mime === "audio/webm" ? bytes.length >= 4 && bytes.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))
      : mime === "image/jpeg" ? bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
      : mime === "image/png" ? bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
      : mime === "image/webp" ? bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP"
      : mime === "image/gif" ? ["GIF87a", "GIF89a"].includes(bytes.toString("ascii", 0, 6))
      : false;
    if (!valid) throw new Error("The downloaded file does not match its declared media type.");
  } finally {
    await handle.close();
  }
}

function safeName(name: string, mime: string) {
  const ext = MIME_EXTENSIONS[mime]!;
  const clean = basename(name).replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-").trim().slice(0, 150);
  return `${(extname(clean) ? clean.slice(0, -extname(clean).length) : clean || "imported-media")}${ext}`;
}

export async function importPublicMedia({ userId, projectId, sourceUrl, requestedName }: { userId: string; projectId: string; sourceUrl: string; requestedName?: string }) {
  const url = parsePublicMediaUrl(sourceUrl);
  const file = await downloadToTemp(url);
  try {
    const assetId = randomUUID();
    const name = safeName(requestedName ?? decodeURIComponent(url.pathname.split("/").pop() || "imported-media"), file.mime);
    const key = `editor/${userId}/${projectId}/${assetId}/${name}`;
    const { bucket, client } = clipStorage();
    await validateMediaSignature(file.path, file.mime);
    await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: createReadStream(/*turbopackIgnore: true*/ file.path), ContentLength: file.size, ContentType: file.mime, Metadata: { owner: userId, project: projectId, media: assetId } }));
    const now = new Date().toISOString();
    const supabase = await studioDatabase();
    const kind = file.mime.startsWith("video/") ? "video" : file.mime.startsWith("audio/") ? "audio" : "image";
    const { error } = await supabase.from("media").insert({ id: assetId, user_id: userId, project_id: projectId, kind, name, storage_key: key, content_type: file.mime, size_bytes: file.size, transcript_status: "not_requested", contact_sheet_status: "not_requested", created_at: now, updated_at: now });
    if (error) {
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key })).catch(() => undefined);
      throw error;
    }
    const asset: EditorAsset = { id: assetId, name, key, contentType: file.mime, size: file.size, durationInFrames: 0, createdAt: now };
    const signedUrl = await getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn: 3600 });
    return { asset, projectId, kind, signedUrl };
  } finally {
    await rm(join(file.path, ".."), { recursive: true, force: true });
  }
}
