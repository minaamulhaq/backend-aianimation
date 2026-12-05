import type { EditorAssetKind } from "@/lib/editor/document";

export type LocalMediaMetadata = {
  kind: EditorAssetKind;
  durationInFrames: number;
  width?: number;
  height?: number;
  thumbnailDataUrl?: string;
  contentType: string;
};

const extensionTypes: Record<string, string> = {
  mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm", m4v: "video/x-m4v",
  mp3: "audio/mpeg", m4a: "audio/mp4", aac: "audio/aac", wav: "audio/wav", ogg: "audio/ogg",
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif",
};

export function editorContentType(file: File) {
  if (file.type) return file.type;
  const extension = file.name.split(".").at(-1)?.toLowerCase() ?? "";
  return extensionTypes[extension] ?? "application/octet-stream";
}

function imageSize(file: File, src: string) {
  return new Promise<{ width: number; height: number }>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
    image.onerror = () => reject(new Error(`Could not read ${file.name}.`));
    image.src = src;
  });
}

function videoMetadata(file: File, src: string) {
  return new Promise<{ duration: number; width: number; height: number; thumbnailDataUrl?: string }>((resolve, reject) => {
    const video = document.createElement("video");
    video.preload = "metadata";
    video.muted = true;
    let settled = false;
    let thumbnailTimer: number | undefined;
    const finish = (result: { duration: number; width: number; height: number; thumbnailDataUrl?: string }) => {
      if (settled) return;
      settled = true;
      if (thumbnailTimer !== undefined) window.clearTimeout(thumbnailTimer);
      video.onloadedmetadata = null;
      video.onloadeddata = null;
      video.onseeked = null;
      video.onerror = null;
      video.removeAttribute("src");
      video.load();
      resolve(result);
    };
    video.onloadedmetadata = () => {
      if (!Number.isFinite(video.duration) || video.duration <= 0) {
        settled = true;
        video.onerror = null;
        reject(new Error(`Could not read the duration of ${file.name}.`));
        return;
      }
      const width = video.videoWidth;
      const height = video.videoHeight;
      const duration = video.duration;
      // Metadata is enough to upload the file. A thumbnail is a convenience,
      // so do not hold the upload if this browser cannot decode a seek frame.
      thumbnailTimer = window.setTimeout(() => finish({ duration, width, height }), 2_000);
      const makeThumbnail = () => {
        try {
          const scale = Math.min(1, 320 / Math.max(width, height));
          const canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.round(width * scale));
          canvas.height = Math.max(1, Math.round(height * scale));
          canvas.getContext("2d")?.drawImage(video, 0, 0, canvas.width, canvas.height);
          const thumbnailDataUrl = canvas.toDataURL("image/jpeg", 0.68);
          finish({ duration, width, height, thumbnailDataUrl: thumbnailDataUrl.length <= 180_000 ? thumbnailDataUrl : undefined });
        } catch {
          finish({ duration, width, height });
        }
      };
      video.onseeked = makeThumbnail;
      if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        video.currentTime = Math.min(1, video.duration / 2);
      } else {
        video.onloadeddata = () => {
          video.currentTime = Math.min(1, video.duration / 2);
        };
      }
    };
    video.onerror = () => {
      if (settled) return;
      settled = true;
      if (thumbnailTimer !== undefined) window.clearTimeout(thumbnailTimer);
      reject(new Error(`Could not read ${file.name}.`));
    };
    video.src = src;
  });
}

function audioMetadata(file: File, src: string) {
  return new Promise<{ duration: number }>((resolve, reject) => {
    const audio = document.createElement("audio");
    audio.preload = "metadata";
    audio.onloadedmetadata = () => {
      if (!Number.isFinite(audio.duration) || audio.duration <= 0) reject(new Error(`Could not read the duration of ${file.name}.`));
      else resolve({ duration: audio.duration });
    };
    audio.onerror = () => reject(new Error(`Could not read ${file.name}.`));
    audio.src = src;
  });
}

export async function inspectEditorFile(file: File, fps: number): Promise<LocalMediaMetadata> {
  const contentType = editorContentType(file);
  const kind: EditorAssetKind = contentType.startsWith("image/") ? "image" : contentType.startsWith("audio/") ? "audio" : "video";
  const objectUrl = URL.createObjectURL(file);
  try {
    if (kind === "image") {
      const dimensions = await imageSize(file, objectUrl);
      return { kind, contentType, durationInFrames: Math.max(1, fps * 5), ...dimensions };
    }
    if (kind === "audio") {
      const metadata = await audioMetadata(file, objectUrl);
      return { kind, contentType, durationInFrames: Math.max(1, Math.round(metadata.duration * fps)) };
    }
    const metadata = await videoMetadata(file, objectUrl);
    return { kind, contentType, durationInFrames: Math.max(1, Math.round(metadata.duration * fps)), width: metadata.width, height: metadata.height, thumbnailDataUrl: metadata.thumbnailDataUrl };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
