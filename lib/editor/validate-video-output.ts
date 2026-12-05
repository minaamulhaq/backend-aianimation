import "server-only";

import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { stat } from "node:fs/promises";
import { promisify } from "node:util";
import { getEditorFfprobePath } from "@/lib/hyperframes/ffmpeg-path";

const execFileAsync = promisify(execFile);
const maxEditorOutputBytes = 1024 ** 3;

type ProbeResult = {
  format?: { format_name?: string; duration?: string };
  streams?: Array<{ codec_type?: string; codec_name?: string; width?: number; height?: number; pix_fmt?: string }>;
};

function hasAlphaPixelFormat(pixelFormat: string | undefined) {
  if (!pixelFormat) return false;
  return /^(?:yuva\d{3}p(?:\d+)?(?:le|be)?|gbrap(?:\d+)?(?:le|be)?|(?:rgba|bgra|argb|abgr)(?:64(?:le|be)|f32(?:le|be))?|ya(?:8|16(?:le|be)?|f32(?:le|be))|pal8)$/i.test(pixelFormat);
}

export async function validateEditorAnimationLayer(path: string, expected: { durationSeconds: number; width: number; height: number }) {
  if (!Number.isFinite(expected.durationSeconds) || expected.durationSeconds <= 0 || expected.durationSeconds > 70 ||
      !Number.isInteger(expected.width) || expected.width < 1 || !Number.isInteger(expected.height) || expected.height < 1) {
    throw new Error("The editor animation layer has invalid expected dimensions or duration.");
  }
  if (!existsSync(path)) throw new Error("The rendered editor animation layer is missing.");
  const file = await stat(path);
  if (!file.isFile() || file.size <= 0 || file.size > maxEditorOutputBytes) {
    throw new Error("The rendered editor animation layer is empty or exceeds the 1 GB limit.");
  }

  let probe: ProbeResult;
  try {
    const result = await execFileAsync(getEditorFfprobePath(), [
      "-v", "error",
      "-show_entries", "format=format_name,duration:stream=codec_type,codec_name,width,height,pix_fmt",
      "-of", "json",
      path,
    ], { windowsHide: true, maxBuffer: 1024 * 1024, timeout: 30_000 });
    probe = JSON.parse(result.stdout) as ProbeResult;
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Unknown probe error.";
    throw new Error(`FFprobe could not validate the transparent editor animation layer: ${detail}`);
  }

  const formatNames = probe.format?.format_name?.split(",") ?? [];
  const duration = Number(probe.format?.duration);
  const video = probe.streams?.find((stream) => stream.codec_type === "video");
  const hasAudio = Boolean(probe.streams?.some((stream) => stream.codec_type === "audio"));
  if (!formatNames.includes("mov") || !Number.isFinite(duration) || Math.abs(duration - expected.durationSeconds) > 0.25 ||
      !video || video.codec_name !== "prores" || video.width !== expected.width || video.height !== expected.height ||
      !hasAlphaPixelFormat(video.pix_fmt) || hasAudio) {
    throw new Error("An editor animation layer must be an alpha-capable ProRes MOV with matching dimensions and duration, and no audio.");
  }
  return { bytes: file.size, durationSeconds: duration, width: video.width!, height: video.height!, pixelFormat: video.pix_fmt! };
}

export async function validateEditorVideoOutput(path: string, expectedDurationSeconds: number, expectedHasAudio?: boolean) {
  if (!Number.isFinite(expectedDurationSeconds) || expectedDurationSeconds <= 0 || expectedDurationSeconds > 70) {
    throw new Error("The editor output duration is outside the export limit.");
  }
  if (!existsSync(path)) throw new Error("The rendered editor video is missing.");
  const file = await stat(path);
  if (!file.isFile() || file.size <= 0 || file.size > maxEditorOutputBytes) {
    throw new Error("The rendered editor video is empty or exceeds the 1 GB export limit.");
  }

  let probe: ProbeResult;
  try {
    const result = await execFileAsync(getEditorFfprobePath(), [
      "-v", "error",
      "-show_entries", "format=format_name,duration:stream=codec_type,codec_name,width,height",
      "-of", "json",
      path,
    ], { windowsHide: true, maxBuffer: 1024 * 1024, timeout: 30_000 });
    probe = JSON.parse(result.stdout) as ProbeResult;
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Unknown probe error.";
    throw new Error(`FFprobe could not validate the rendered editor video: ${detail}`);
  }

  const formatNames = probe.format?.format_name?.split(",") ?? [];
  const duration = Number(probe.format?.duration);
  const video = probe.streams?.find((stream) => stream.codec_type === "video");
  const hasAudio = Boolean(probe.streams?.some((stream) => stream.codec_type === "audio"));
  const durationToleranceSeconds = 0.25;
  if (!formatNames.includes("mp4") || !Number.isFinite(duration) ||
      Math.abs(duration - expectedDurationSeconds) > durationToleranceSeconds ||
      (expectedHasAudio !== undefined && hasAudio !== expectedHasAudio) ||
      video?.codec_name !== "h264" || !Number.isInteger(video.width) || video.width! < 1 ||
      !Number.isInteger(video.height) || video.height! < 1) {
    throw new Error("The rendered editor video has an invalid MP4 container, H.264 video stream, audio track, dimensions, or duration.");
  }

  return { bytes: file.size, durationSeconds: duration, width: video.width!, height: video.height!, videoCodec: video.codec_name, hasAudio };
}
