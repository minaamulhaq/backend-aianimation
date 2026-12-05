import "server-only";

import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { existsSync } from "node:fs";
import { getEditorFfmpegPath } from "@/lib/hyperframes/ffmpeg-path";
import { buildEditorCompositeFilterGraph } from "@/lib/editor/compositor-graph";
import { validateEditorVideoOutput } from "@/lib/editor/validate-video-output";

const execFileAsync = promisify(execFile);

export async function compositeEditorLayers({
  basePath,
  overlayPaths,
  durationSeconds,
}: {
  basePath: string;
  overlayPaths: string[];
  durationSeconds: number;
}) {
  if (!existsSync(basePath)) throw new Error("The base video render is missing.");
  if (overlayPaths.some((overlay) => !existsSync(overlay))) throw new Error("An animation layer render is missing.");
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0 || durationSeconds > 70) throw new Error("The composite duration is outside the editor export limit.");
  if (overlayPaths.length > 24) throw new Error("This export has too many animation lanes to composite safely.");
  const baseValidation = await validateEditorVideoOutput(basePath, durationSeconds);
  if (overlayPaths.length === 0) return readFile(basePath);

  const directory = await mkdtemp(join(tmpdir(), "aivid-editor-composite-"));
  const outputPath = join(directory, "composite.mp4");
  try {
    const inputArgs = ["-i", basePath];
    for (const overlayPath of overlayPaths) inputArgs.push("-i", overlayPath);

    const graph = buildEditorCompositeFilterGraph(overlayPaths.length);
    const outputLabel = `composite${overlayPaths.length - 1}`;
    await execFileAsync(getEditorFfmpegPath(), [
      "-hide_banner", "-loglevel", "error", "-y",
      ...inputArgs,
      "-filter_complex", graph,
      "-map", `[${outputLabel}]`, "-map", "0:a?",
      "-t", durationSeconds.toFixed(3),
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p",
      "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", "-f", "mp4", outputPath,
    ], { windowsHide: true, maxBuffer: 4 * 1024 * 1024 });
    await validateEditorVideoOutput(outputPath, durationSeconds, baseValidation.hasAudio);
    return await readFile(outputPath);
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function compositeEditorPreviewFrame({ baseJpeg, overlayPngs }: { baseJpeg: Uint8Array; overlayPngs: Uint8Array[] }) {
  if (baseJpeg.byteLength === 0 || overlayPngs.some((image) => image.byteLength === 0)) throw new Error("An editor preview frame is empty.");
  if (overlayPngs.length > 24) throw new Error("This preview has too many animation layers to composite.");
  if (overlayPngs.length === 0) return Buffer.from(baseJpeg);

  const directory = await mkdtemp(join(tmpdir(), "aivid-editor-preview-frame-"));
  const basePath = join(directory, "base.jpg");
  const outputPath = join(directory, "preview.jpg");
  try {
    await writeFile(basePath, baseJpeg, { flag: "wx" });
    const overlayPaths: string[] = [];
    for (const [index, image] of overlayPngs.entries()) {
      const path = join(directory, `layer-${index}.png`);
      await writeFile(path, image, { flag: "wx" });
      overlayPaths.push(path);
    }
    const inputArgs = ["-i", basePath];
    for (const path of overlayPaths) inputArgs.push("-i", path);
    const graph: string[] = [];
    let previous = "0:v";
    overlayPaths.forEach((_, index) => {
      const output = `preview${index}`;
      graph.push(`[${previous}][${index + 1}:v]overlay=0:0:format=auto[${output}]`);
      previous = output;
    });
    await execFileAsync(getEditorFfmpegPath(), [
      "-hide_banner", "-loglevel", "error", "-y", ...inputArgs,
      "-filter_complex", graph.join(";"), "-map", `[${previous}]`, "-frames:v", "1", "-q:v", "3", "-f", "image2", outputPath,
    ], { windowsHide: true, maxBuffer: 4 * 1024 * 1024 });
    return await readFile(outputPath);
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => undefined);
  }
}
