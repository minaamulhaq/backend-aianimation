import "server-only";

import ffmpegStatic from "ffmpeg-static";
import ffprobeStatic from "ffprobe-static";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { getFfmpegBinary, getFfprobeBinary } from "@hyperframes/engine";

function findExistingPath(configuredPath: string | undefined, candidates: Array<string | null | undefined>, label: string) {
  const configured = configuredPath?.trim();
  if (configured) {
    if (existsSync(configured)) return configured;
    throw new Error(`${label} was not found at the configured path.`);
  }
  const candidate = candidates.find((path): path is string => Boolean(path && existsSync(path)));
  if (candidate) return candidate;
  throw new Error(`${label} is unavailable. Install it or set its HYPERFRAMES_*_PATH environment variable.`);
}

export function getEditorFfmpegPath() {
  const configured = process.env.HYPERFRAMES_FFMPEG_PATH?.trim();
  const path = findExistingPath(configured, [getFfmpegBinary(), ffmpegStatic], "FFmpeg");
  if (!configured && path === ffmpegStatic) process.env.HYPERFRAMES_FFMPEG_PATH = path;
  return path;
}

export function getEditorFfprobePath() {
  const configured = process.env.HYPERFRAMES_FFPROBE_PATH?.trim();
  const path = findExistingPath(configured, [getFfprobeBinary(), ffprobeStatic.path], "FFprobe");
  if (!configured && path === ffprobeStatic.path) process.env.HYPERFRAMES_FFPROBE_PATH = path;
  return path;
}

function assertVersionAtLeast(path: string, label: "FFmpeg" | "FFprobe") {
  let versionOutput: string;
  try {
    versionOutput = execFileSync(path, ["-version"], { encoding: "utf8", windowsHide: true, timeout: 5_000, stdio: ["ignore", "pipe", "pipe"] });
  } catch {
    throw new Error(`${label} could not start. Check the configured binary and its runtime dependencies.`);
  }

  const version = new RegExp(`${label.toLowerCase()} version\\s+([0-9]+)\\.([0-9]+)`, "i").exec(versionOutput);
  if (!version || Number(version[1]) < 7) {
    throw new Error(`HyperFrames requires ${label} 7 or newer; the configured binary reports ${version?.[0] ?? "an unknown version"}.`);
  }
}

export function assertHyperframesLocalMediaTools() {
  const ffmpeg = getEditorFfmpegPath();
  const ffprobe = getEditorFfprobePath();
  assertVersionAtLeast(ffmpeg, "FFmpeg");
  assertVersionAtLeast(ffprobe, "FFprobe");
}
