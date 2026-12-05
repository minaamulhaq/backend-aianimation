import "server-only";
import {
  captureFrameToBuffer,
  closeCaptureSession,
  createCaptureSession,
  createFileServer,
  createRenderJob,
  executeRenderJob,
  initializeSession,
} from "@hyperframes/producer";
import { resolveHeadlessShellPath } from "@hyperframes/engine";
import { constants as fsConstants, createWriteStream, existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import type { Readable } from "node:stream";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { assertHyperframesLocalMediaTools, getEditorFfmpegPath } from "@/lib/hyperframes/ffmpeg-path";

const execFileAsync = promisify(execFile);

type HyperframesRenderInput = {
  html: string;
  fps: number;
  assets?: Array<{ path: string; body: Readable }>;
  format?: "mp4" | "mov";
  saveTo?: string;
  onProgress?: (progress: number) => Promise<void>;
};

export async function renderHyperframesStillFrames({
  html,
  fps,
  width,
  height,
  frames,
}: {
  html: string;
  fps: number;
  width: number;
  height: number;
  frames: number[];
}) {
  if (!Number.isInteger(fps) || fps < 1 || fps > 120) throw new Error("HyperFrames review frames require an integer frame rate from 1 to 120.");
  if (!Number.isInteger(width) || width < 1 || !Number.isInteger(height) || height < 1) throw new Error("HyperFrames review frames require valid composition dimensions.");
  if (!frames.length || frames.length > 4 || frames.some((frame) => !Number.isInteger(frame) || frame < 0)) {
    throw new Error("Request between one and four valid HyperFrames review frames.");
  }

  const projectDir = await mkdtemp(join(tmpdir(), "aivid-hyperframes-stills-"));
  const outputDir = join(projectDir, "frames");
  let fileServer: Awaited<ReturnType<typeof createFileServer>> | null = null;
  let session: Awaited<ReturnType<typeof createCaptureSession>> | null = null;
  try {
    await writeFile(join(projectDir, "index.html"), html, { encoding: "utf8", flag: "wx" });
    fileServer = await createFileServer({ projectDir, port: 0, fps: { num: fps, den: 1 } });
    session = await createCaptureSession(fileServer.url, outputDir, {
      width,
      height,
      fps: { num: fps, den: 1 },
      format: "png",
      transparent: true,
    }, null, { forceScreenshot: true });
    await initializeSession(session);
    const captures: Array<{ frame: number; png: string }> = [];
    for (const frame of frames) {
      const captured = await captureFrameToBuffer(session, frame, frame / fps);
      captures.push({ frame, png: captured.buffer.toString("base64") });
    }
    return captures;
  } finally {
    if (session) await closeCaptureSession(session).catch(() => undefined);
    fileServer?.close();
    await rm(projectDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

export function renderHyperframesComposition(input: HyperframesRenderInput & { saveTo: string }): Promise<string>;
export function renderHyperframesComposition(input: HyperframesRenderInput & { saveTo?: undefined }): Promise<Buffer>;
export async function renderHyperframesComposition({
  html,
  fps,
  assets = [],
  format = "mp4",
  saveTo,
  onProgress,
}: HyperframesRenderInput): Promise<Buffer | string> {
  const browserPath = resolveHeadlessShellPath();
  if (!browserPath || !existsSync(browserPath)) {
    throw new Error("HyperFrames export needs its pinned headless Chrome browser. Run `npx hyperframes browser ensure` on the render worker or set PRODUCER_HEADLESS_SHELL_PATH.");
  }
  assertHyperframesLocalMediaTools();
  const projectDir = await mkdtemp(join(tmpdir(), "aivid-hyperframes-"));
  const outputPath = join(projectDir, format === "mov" ? "output.mov" : "output.mp4");
  if (saveTo && !saveTo.toLowerCase().endsWith(format === "mov" ? ".mov" : ".mp4")) {
    await rm(projectDir, { recursive: true, force: true });
    throw new Error("The HyperFrames output path extension must match its selected format.");
  }
  try {
    for (const asset of assets) {
      if (!/^media\/[a-f0-9-]{36}\.[a-z0-9]{1,8}$/i.test(asset.path)) throw new Error("HyperFrames media paths must be project-local asset files.");
      const target = join(projectDir, asset.path);
      await mkdir(join(projectDir, "media"), { recursive: true });
      await pipeline(asset.body, createWriteStream(target, { flags: "wx" }));
    }
    await writeFile(join(projectDir, "index.html"), html, { encoding: "utf8", flag: "wx" });
    const job = createRenderJob({ fps, quality: "standard", format, workers: 1 });
    await executeRenderJob(job, projectDir, outputPath, async (current) => {
      if (onProgress) await onProgress(Math.max(1, Math.min(99, Math.round(current.progress))));
    });
    if (job.status !== "complete") throw new Error(job.error || "HyperFrames did not complete the video render.");
    if (saveTo) {
      await mkdir(dirname(saveTo), { recursive: true });
      await copyFile(outputPath, saveTo, fsConstants.COPYFILE_EXCL);
      return saveTo;
    }
    return await readFile(outputPath);
  } finally {
    await rm(projectDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

export function extractHyperframesFrames(video: Uint8Array, times: number[], format: "png"): Promise<Array<{ frame: number; png: string }>>;
export function extractHyperframesFrames(video: Uint8Array, times: number[], format?: "jpeg"): Promise<Array<{ frame: number; jpeg: string }>>;
export async function extractHyperframesFrames(video: Uint8Array, times: number[], format: "jpeg" | "png" = "jpeg") {
  const ffmpeg = getEditorFfmpegPath();
  if (!existsSync(ffmpeg)) throw new Error("HyperFrames frame inspection needs FFmpeg 7+.");
  const directory = await mkdtemp(join(tmpdir(), "aivid-hyperframes-frames-"));
  const videoPath = join(directory, "render.video");
  try {
    await writeFile(videoPath, video, { flag: "wx" });
    return await Promise.all(times.map(async (time, index) => {
      const framePath = join(directory, `frame-${index}.${format === "png" ? "png" : "jpg"}`);
      const outputArgs = format === "png" ? ["-vf", "format=rgba", "-frames:v", "1", "-pix_fmt", "rgba", "-f", "image2"] : ["-frames:v", "1", "-q:v", "3", "-f", "image2"];
      await execFileAsync(ffmpeg, ["-hide_banner", "-loglevel", "error", "-ss", Math.max(0, time).toFixed(3), "-i", videoPath, ...outputArgs, framePath], { windowsHide: true, maxBuffer: 2 * 1024 * 1024 });
      return format === "png"
        ? { frame: index, png: (await readFile(framePath)).toString("base64") }
        : { frame: index, jpeg: (await readFile(framePath)).toString("base64") };
    }));
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => undefined);
  }
}
