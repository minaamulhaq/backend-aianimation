import "server-only";

import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { DeleteObjectCommand, GetObjectCommand } from "@aws-sdk/client-s3";
import { SFNClient, StopExecutionCommand } from "@aws-sdk/client-sfn";
import { getRenderProgress, renderToLambda } from "@hyperframes/aws-lambda";
import { resolveHeadlessShellPath } from "@hyperframes/engine";
import { createWriteStream } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import type { Readable } from "node:stream";
import { clipStorage } from "@/lib/clipping/server";
import { assertHyperframesLocalMediaTools } from "@/lib/hyperframes/ffmpeg-path";
import { readHyperframesLambdaConfig } from "@/lib/hyperframes/lambda-config";

export function assertHyperframesRenderConfigured(fps?: number) {
  if (readHyperframesLambdaConfig()) {
    if (fps !== undefined && !([24, 25, 30, 60] as const).includes(fps as 24 | 25 | 30 | 60)) {
      throw new Error("HyperFrames Lambda exports support 24, 25, 30, or 60 FPS.");
    }
    return;
  }
  const browserPath = resolveHeadlessShellPath();
  if (!browserPath || !existsSync(browserPath)) {
    throw new Error("HyperFrames local rendering needs its pinned browser, or configure HYPERFRAMES_LAMBDA_REGION, HYPERFRAMES_LAMBDA_BUCKET, and HYPERFRAMES_LAMBDA_STATE_MACHINE_ARN.");
  }
  assertHyperframesLocalMediaTools();
}

async function waitForRender(executionArn: string, region: string, sfn: SFNClient, onProgress?: (progress: number) => Promise<void>) {
  while (true) {
    const progress = await getRenderProgress({ executionArn, region, sfn });
    await onProgress?.(Math.max(1, Math.min(99, Math.round(progress.overallProgress * 100))));
    if (progress.status === "SUCCEEDED") {
      if (!progress.outputFile?.s3Uri) throw new Error("HyperFrames Lambda finished without an output file.");
      return progress.outputFile.s3Uri;
    }
    if (progress.status !== "RUNNING") {
      const detail = progress.errors.map((item) => `${item.state}: ${item.error} ${item.cause}`).join("; ");
      throw new Error(`HyperFrames Lambda render ${progress.status.toLowerCase()}${detail ? `: ${detail}` : " without a reported cause."}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 5_000));
  }
}

function parseS3Uri(uri: string) {
  const match = /^s3:\/\/([a-z0-9.-]{3,63})\/(.+)$/i.exec(uri);
  if (!match) throw new Error("HyperFrames Lambda returned an invalid output location.");
  return { bucket: match[1], key: match[2] };
}

export async function renderHyperframesLayerOnLambda(input: {
  html: string;
  fps: number;
  width: number;
  height: number;
  exportId: string;
  laneId: string;
  targetPath: string;
  onInit?: (executionArn: string, bucketName: string) => Promise<void>;
  onProgress?: (progress: number) => Promise<void>;
}) {
  const config = readHyperframesLambdaConfig();
  if (!config) return false;
  if (!([24, 25, 30, 60] as const).includes(input.fps as 24 | 25 | 30 | 60)) throw new Error("HyperFrames Lambda supports 24, 25, 30, or 60 FPS.");
  const fps = input.fps as 24 | 25 | 30 | 60;

  const projectDir = await mkdtemp(join(tmpdir(), "aivid-hyperframes-lambda-"));
  const attemptId = randomUUID().replaceAll("-", "");
  const siteKey = `editor-hyperframes/${input.exportId}/${attemptId}/${input.laneId}.mov`;
  const executionName = `aivid-${input.exportId.replaceAll("-", "")}-${attemptId}`.slice(0, 80);
  const { client } = clipStorage(config.region);
  let sfn: SFNClient | null = null;
  let executionArn: string | null = null;
  let renderSucceeded = false;
  let outputLocation = { bucket: config.bucketName, key: siteKey };
  try {
    await writeFile(join(projectDir, "index.html"), input.html, { encoding: "utf8", flag: "wx" });
    const credentials = await client.config.credentials();
    const stateMachine = new SFNClient({ region: config.region, credentials });
    sfn = stateMachine;
    const handle = await renderToLambda({
      projectDir,
      bucketName: config.bucketName,
      stateMachineArn: config.stateMachineArn,
      region: config.region,
      outputKey: siteKey,
      executionName,
      s3: client as NonNullable<Parameters<typeof renderToLambda>[0]["s3"]>,
      sfn,
      config: {
        fps,
        width: input.width,
        height: input.height,
        format: "mov",
        proresProfile: "4444",
        targetChunkFrames: 300,
        maxParallelChunks: 4,
        runtimeCap: "lambda",
      },
    });
    executionArn = handle.executionArn;
    await input.onInit?.(handle.executionArn, config.bucketName);
    const outputUri = await waitForRender(handle.executionArn, config.region, stateMachine, input.onProgress);
    renderSucceeded = true;
    const completedOutput = parseS3Uri(outputUri);
    if (completedOutput.bucket !== config.bucketName || completedOutput.key !== siteKey) {
      throw new Error("HyperFrames Lambda returned an unexpected output location.");
    }
    outputLocation = completedOutput;
    const stored = await client.send(new GetObjectCommand({ Bucket: outputLocation.bucket, Key: outputLocation.key }));
    if (!stored.Body) throw new Error("HyperFrames Lambda returned an empty transparent animation layer.");
    await pipeline(stored.Body as Readable, createWriteStream(input.targetPath, { flags: "wx" }));
    return true;
  } finally {
    if (executionArn && !renderSucceeded && sfn) {
      await sfn.send(new StopExecutionCommand({ executionArn, error: "EditorRenderAborted", cause: "The editor render step did not complete successfully." })).catch(() => undefined);
    }
    sfn?.destroy();
    await client.send(new DeleteObjectCommand({ Bucket: outputLocation.bucket, Key: outputLocation.key })).catch(() => undefined);
    client.destroy();
    await rm(projectDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function stopHyperframesLambdaRender(executionArn: string) {
  const config = readHyperframesLambdaConfig();
  if (!config) throw new Error("HyperFrames Lambda is not configured.");
  const { client } = clipStorage(config.region);
  let sfn: SFNClient | null = null;
  try {
    sfn = new SFNClient({ region: config.region, credentials: await client.config.credentials() });
    await sfn.send(new StopExecutionCommand({ executionArn, error: "EditorExportCancelled", cause: "The user cancelled this editor export." }));
  } finally {
    sfn?.destroy();
    client.destroy();
  }
}
