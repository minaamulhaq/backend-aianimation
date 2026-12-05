import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import ffmpegPath from "ffmpeg-static";
import ffprobe from "ffprobe-static";
import { createReadStream, createWriteStream, existsSync } from "node:fs";
import { execFile } from "node:child_process";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { spawn } from "node:child_process";
import { promisify } from "node:util";
const MAX_DURATION_SECONDS = 70;
const MAX_OVERLAY_LAYERS = 24;
const MAX_INPUT_BYTES = 8 * 1024 ** 3;
const MAX_OUTPUT_BYTES = 1024 ** 3;
const execFileAsync = promisify(execFile);

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function cancellationRequested(s3, bucket, key) {
  try {
    await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return true;
  } catch (error) {
    const status = error?.$metadata?.httpStatusCode;
    if (status === 404 || error?.name === "NotFound" || error?.name === "NoSuchKey") return false;
    throw error;
  }
}

async function runFfmpegCancellable(args, { s3, bucket, cancellationKey }) {
  const child = spawn(ffmpegPath, args, { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
  let finished = false;
  let stderr = "";
  child.stderr.on("data", (chunk) => {
    if (stderr.length < 8192) stderr += chunk.toString("utf8").slice(0, 8192 - stderr.length);
  });
  const processResult = new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code, signal) => {
      finished = true;
      if (code === 0) resolve();
      else reject(new Error(`FFmpeg compositor exited with ${signal || `code ${code}`}.${stderr ? ` ${stderr.trim()}` : ""}`));
    });
  });
  const cancellationMonitor = (async () => {
    while (!finished) {
      await delay(2000);
      if (finished) return;
      if (!await cancellationRequested(s3, bucket, cancellationKey)) continue;
      child.kill("SIGTERM");
      await Promise.race([processResult.catch(() => undefined), delay(3000)]);
      if (!finished) child.kill("SIGKILL");
      throw new Error("Editor export was cancelled.");
    }
  })();
  try {
    await Promise.race([processResult, cancellationMonitor]);
  } finally {
    if (!finished) {
      child.kill("SIGTERM");
      await Promise.race([processResult.catch(() => undefined), delay(3000)]);
      if (!finished) child.kill("SIGKILL");
    }
    finished = true;
  }
}

async function validateOutputVideo(path, expectedDurationSeconds, expectedMedia = {}) {
  if (!ffprobe?.path || !existsSync(ffprobe.path)) throw new Error("FFprobe is missing from the editor compositor package.");
  const result = await execFileAsync(ffprobe.path, [
    "-v", "error",
    "-show_entries", "format=format_name,duration:stream=codec_type,codec_name,width,height",
    "-of", "json",
    path,
  ], { windowsHide: true, maxBuffer: 1024 * 1024, timeout: 30_000 });
  const probe = JSON.parse(result.stdout);
  const formatNames = probe.format?.format_name?.split(",") ?? [];
  const durationSeconds = Number(probe.format?.duration);
  const video = probe.streams?.find((stream) => stream.codec_type === "video");
  const hasAudio = Boolean(probe.streams?.some((stream) => stream.codec_type === "audio"));
  if (!formatNames.includes("mp4") || !Number.isFinite(durationSeconds) ||
      Math.abs(durationSeconds - expectedDurationSeconds) > 0.25 || video?.codec_name !== "h264" ||
      (expectedMedia.hasAudio !== undefined && hasAudio !== expectedMedia.hasAudio) ||
      (expectedMedia.width !== undefined && video.width !== expectedMedia.width) ||
      (expectedMedia.height !== undefined && video.height !== expectedMedia.height) ||
      !Number.isInteger(video.width) || video.width < 1 || !Number.isInteger(video.height) || video.height < 1) {
    throw new Error("The compositor output has an invalid MP4 container, H.264 video stream, audio track, dimensions, or duration.");
  }
  return { durationSeconds, width: video.width, height: video.height, videoCodec: video.codec_name, hasAudio };
}

function validUuid(value) {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function validateEvent(event) {
  if (!event || !validUuid(event.exportId) || !validUuid(event.projectId) ||
      typeof event.userId !== "string" || !/^user_[A-Za-z0-9_-]{1,120}$/.test(event.userId) ||
      !validUuid(event.attemptId) ||
      !Number.isFinite(event.durationSeconds) || event.durationSeconds <= 0 || event.durationSeconds > MAX_DURATION_SECONDS ||
      !Number.isInteger(event.overlayCount) || event.overlayCount < 1 || event.overlayCount > MAX_OVERLAY_LAYERS) {
    throw new Error("Invalid editor compositor request.");
  }
  return event;
}

export async function handler(rawEvent) {
  const event = validateEvent(rawEvent);
  const bucket = process.env.EDITOR_RENDER_BUCKET;
  if (!bucket) throw new Error("EDITOR_RENDER_BUCKET is not configured.");
  if (!ffmpegPath || !existsSync(ffmpegPath)) throw new Error("The FFmpeg binary is missing from the compositor package.");

  const prefix = `editor-render-work/${event.userId}/${event.projectId}/${event.exportId}/${event.attemptId}`;
  const baseKey = `${prefix}/base.mp4`;
  const overlayKeys = Array.from({ length: event.overlayCount }, (_, index) => `${prefix}/layer-${index}.mov`);
  const keys = [baseKey, ...overlayKeys];
  const temporaryOutputKey = `${prefix}/composite.mp4`;
  const cancellationKey = `${prefix}/cancel.json`;
  const s3 = new S3Client({ region: process.env.AWS_REGION });
  const directory = await mkdtemp(join(tmpdir(), "aivid-editor-compositor-"));
  let outputUploaded = false;

  try {
    const sizes = await Promise.all(keys.map(async (Key) => {
      const result = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key }));
      if (!Number.isSafeInteger(result.ContentLength) || result.ContentLength <= 0) {
        throw new Error("An editor render input is empty or has an invalid size.");
      }
      return result.ContentLength;
    }));
    if (sizes.reduce((total, size) => total + size, 0) > MAX_INPUT_BYTES) {
      throw new Error("Editor render layers exceed the compositor's 8 GB temporary input limit.");
    }

    const inputPaths = [join(directory, "base.mp4"), ...overlayKeys.map((_, index) => join(directory, `layer-${index}.mov`))];
    const downloads = await Promise.allSettled(keys.map(async (Key, index) => {
      const object = await s3.send(new GetObjectCommand({ Bucket: bucket, Key }));
      if (!object.Body) throw new Error("An editor render input could not be downloaded from S3.");
      await pipeline(object.Body, createWriteStream(inputPaths[index], { flags: "wx" }));
    }));
    const downloadFailure = downloads.find((result) => result.status === "rejected");
    if (downloadFailure?.status === "rejected") throw downloadFailure.reason;
    if (await cancellationRequested(s3, bucket, cancellationKey)) throw new Error("Editor export was cancelled.");
    const baseValidation = await validateOutputVideo(inputPaths[0], event.durationSeconds);

    const filterGraph = [];
    let previous = "0:v";
    overlayKeys.forEach((_, index) => {
      const output = `composite${index}`;
      filterGraph.push(`[${previous}][${index + 1}:v]overlay=0:0:eof_action=pass:format=auto[${output}]`);
      previous = output;
    });
    const outputPath = join(directory, "composite.mp4");
    const args = ["-hide_banner", "-loglevel", "error", "-y"];
    for (const path of inputPaths) args.push("-i", path);
    args.push(
      "-filter_complex", filterGraph.join(";"),
      "-map", `[${previous}]`, "-map", "0:a?",
      "-t", event.durationSeconds.toFixed(3),
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p",
      "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", "-f", "mp4", outputPath,
    );
    await runFfmpegCancellable(args, { s3, bucket, cancellationKey });

    const outputStat = await stat(outputPath);
    if (!outputStat.isFile() || outputStat.size <= 0 || outputStat.size > MAX_OUTPUT_BYTES) {
      throw new Error("The composite video is empty or exceeds the 1 GB export limit.");
    }
    const validation = await validateOutputVideo(outputPath, event.durationSeconds, baseValidation);
    if (await cancellationRequested(s3, bucket, cancellationKey)) throw new Error("Editor export was cancelled.");
    await s3.send(new PutObjectCommand({
      Bucket: bucket,
      Key: temporaryOutputKey,
      Body: createReadStream(outputPath),
      ContentLength: outputStat.size,
      ContentType: "video/mp4",
    }));
    outputUploaded = true;
    return { ok: true, bucket, outputKey: temporaryOutputKey, bytes: outputStat.size, ...validation };
  } catch (error) {
    if (outputUploaded) await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: temporaryOutputKey })).catch(() => undefined);
    throw error;
  } finally {
    await Promise.all(keys.map((Key) => s3.send(new DeleteObjectCommand({ Bucket: bucket, Key })).catch((error) => {
      console.error("Could not remove an editor compositor input:", error);
    })));
    await rm(directory, { recursive: true, force: true }).catch(() => undefined);
    s3.destroy();
  }
}
