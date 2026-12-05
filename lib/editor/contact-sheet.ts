"use client";

const columns = 3;
const rows = 4;
const tileWidth = 320;
const tileHeight = 220;

function seek(video: HTMLVideoElement, time: number) {
  return new Promise<void>((resolve, reject) => {
    const timeout = window.setTimeout(() => finish(new Error("Frame extraction timed out.")), 4000);
    const finish = (error?: Error) => {
      window.clearTimeout(timeout);
      video.removeEventListener("seeked", onSeeked);
      if (error) reject(error);
      else resolve();
    };
    const onSeeked = () => finish();
    video.addEventListener("seeked", onSeeked, { once: true });
    video.currentTime = time;
  });
}

/** Builds a timestamped 12-frame JPEG contact sheet in the browser. */
export async function createEditorContactSheet(file: File): Promise<string | undefined> {
  const source = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.muted = true;
  video.preload = "auto";
  video.playsInline = true;
  try {
    video.src = source;
    await new Promise<void>((resolve, reject) => {
      video.onloadeddata = () => resolve();
      video.onerror = () => reject(new Error("Could not decode the video for its contact sheet."));
    });
    if (!Number.isFinite(video.duration) || video.duration <= 0) return undefined;
    const canvas = document.createElement("canvas");
    canvas.width = columns * tileWidth;
    canvas.height = rows * tileHeight;
    const context = canvas.getContext("2d");
    if (!context) return undefined;
    context.fillStyle = "#111114";
    context.fillRect(0, 0, canvas.width, canvas.height);
    for (let index = 0; index < columns * rows; index += 1) {
      const seconds = Math.min(video.duration - 0.04, video.duration * (index + 0.5) / (columns * rows));
      await seek(video, Math.max(0, seconds));
      const x = (index % columns) * tileWidth;
      const y = Math.floor(index / columns) * tileHeight;
      const imageHeight = tileHeight - 26;
      const scale = Math.min(tileWidth / video.videoWidth, imageHeight / video.videoHeight);
      const width = video.videoWidth * scale;
      const height = video.videoHeight * scale;
      context.drawImage(video, x + (tileWidth - width) / 2, y + (imageHeight - height) / 2, width, height);
      context.fillStyle = "#111114";
      context.fillRect(x, y + imageHeight, tileWidth, 26);
      context.fillStyle = "#ffffff";
      context.font = "14px sans-serif";
      const minutes = Math.floor(seconds / 60);
      const remainder = Math.floor(seconds % 60);
      context.fillText(`${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`, x + 9, y + imageHeight + 18);
    }
    const dataUrl = canvas.toDataURL("image/jpeg", 0.74);
    return dataUrl.length <= 2_000_000 ? dataUrl : undefined;
  } catch {
    return undefined;
  } finally {
    video.pause();
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(source);
  }
}
