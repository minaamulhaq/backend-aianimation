import "server-only";

import { Upload } from "@aws-sdk/lib-storage";
import { InvokeCommand, LambdaClient } from "@aws-sdk/client-lambda";
import { CopyObjectCommand, DeleteObjectCommand, HeadObjectCommand } from "@aws-sdk/client-s3";
import { randomUUID } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { stat } from "node:fs/promises";
import { clipStorage } from "@/lib/clipping/server";
import { getEditorFfmpegPath } from "@/lib/hyperframes/ffmpeg-path";
import { validateEditorVideoOutput } from "@/lib/editor/validate-video-output";

const maxLayers = 24;
const maxInputBytes = 8 * 1024 ** 3;

export function assertEditorCompositorConfigured(hasAnimationLayers: boolean) {
  if (!hasAnimationLayers) return;
  if (process.env.EDITOR_COMPOSITOR_LAMBDA_FUNCTION_NAME) {
    if (!(process.env.EDITOR_COMPOSITOR_AWS_REGION || process.env.AWS_REGION || process.env.REMOTION_AWS_REGION)) {
      throw new Error("Set EDITOR_COMPOSITOR_AWS_REGION, AWS_REGION, or REMOTION_AWS_REGION before exporting animation layers.");
    }
    return;
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error("The FFmpeg compositor Lambda is required for production editor exports. Set EDITOR_COMPOSITOR_LAMBDA_FUNCTION_NAME.");
  }
  if (!existsSync(getEditorFfmpegPath())) throw new Error("FFmpeg is required to combine animation layers into the editor export.");
}

export async function compositeEditorLayersOnLambda(input: {
  basePath: string;
  overlayPaths: string[];
  projectId: string;
  exportId: string;
  userId: string;
  durationSeconds: number;
  onRenderInit?: (renderId: string, bucketName: string) => Promise<void>;
  onProgress?: (progress: number) => Promise<void>;
}): Promise<{ bucket: string; outputKey: string } | null> {
  const functionName = process.env.EDITOR_COMPOSITOR_LAMBDA_FUNCTION_NAME;
  if (!functionName) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("The FFmpeg compositor Lambda is required for production editor exports. Set EDITOR_COMPOSITOR_LAMBDA_FUNCTION_NAME.");
    }
    return null;
  }
  if (input.overlayPaths.length < 1 || input.overlayPaths.length > maxLayers) throw new Error("The FFmpeg compositor accepts one to 24 animation layers.");
  if (!Number.isFinite(input.durationSeconds) || input.durationSeconds <= 0 || input.durationSeconds > 70) throw new Error("The composite duration is outside the editor export limit.");

  const region = process.env.EDITOR_COMPOSITOR_AWS_REGION || process.env.AWS_REGION || process.env.REMOTION_AWS_REGION;
  if (!region) throw new Error("Set EDITOR_COMPOSITOR_AWS_REGION or REMOTION_AWS_REGION before using the FFmpeg compositor Lambda.");
  const attemptId = randomUUID();
  const prefix = `editor-render-work/${input.userId}/${input.projectId}/${input.exportId}/${attemptId}`;
  const baseKey = `${prefix}/base.mp4`;
  const overlayKeys = input.overlayPaths.map((_, index) => `${prefix}/layer-${index}.mov`);
  const outputKey = `editor-exports/${input.userId}/${input.exportId}.mp4`;
  const temporaryOutputKey = `${prefix}/composite.mp4`;
  const keys = [baseKey, ...overlayKeys];
  const paths = [input.basePath, ...input.overlayPaths];
  const sizes = await Promise.all(paths.map(async (path) => {
    const info = await stat(path);
    if (!info.isFile() || info.size <= 0) throw new Error("An editor render layer is empty.");
    return info.size;
  }));
  if (sizes.reduce((total, size) => total + size, 0) > maxInputBytes) {
    throw new Error("Rendered layers exceed the compositor's 8 GB temporary input limit.");
  }
  const baseValidation = await validateEditorVideoOutput(input.basePath, input.durationSeconds);

  const { bucket, client } = clipStorage(region);
  let lambda: LambdaClient | null = null;
  let invokeAttempted = false;
  const uploadedBytes = paths.map(() => 0);
  const totalInputBytes = sizes.reduce((total, size) => total + size, 0);
  let lastUploadProgress = 92;
  let queuedProgress: Promise<void> = Promise.resolve();
  let progressError: unknown;
  try {
    const credentials = await client.config.credentials();
    const lambdaClient = new LambdaClient({ region, credentials, maxAttempts: 1 });
    lambda = lambdaClient;
    const uploadLayer = (index: number) => {
      const key = keys[index];
      const path = paths[index];
      const size = sizes[index];
      if (!key || !path || !size) throw new Error("An editor render layer could not be staged for upload.");
      const upload = new Upload({
        client,
        params: {
          Bucket: bucket,
          Key: key,
          Body: createReadStream(path),
          ContentLength: size,
          ContentType: index === 0 ? "video/mp4" : "video/quicktime",
        },
        queueSize: 2,
        partSize: 64 * 1024 * 1024,
        leavePartsOnError: false,
      });
      upload.on("httpUploadProgress", (progress) => {
        if (typeof progress.loaded !== "number" || !Number.isFinite(progress.loaded)) return;
        uploadedBytes[index] = Math.min(size, progress.loaded);
        const totalLoadedBytes = uploadedBytes.reduce((total, loaded) => total + loaded, 0);
        const nextProgress = Math.min(94, 92 + Math.floor(totalLoadedBytes / totalInputBytes * 3));
        if (nextProgress <= lastUploadProgress) return;
        lastUploadProgress = nextProgress;
        queuedProgress = queuedProgress.then(() => input.onProgress?.(nextProgress)).then(() => undefined, (error: unknown) => {
          progressError ??= error;
        });
      });
      return upload.done();
    };
    for (let offset = 0; offset < paths.length; offset += 2) {
      const uploadResults = await Promise.allSettled(paths.slice(offset, offset + 2).map((_, index) => uploadLayer(offset + index)));
      const uploadFailure = uploadResults.find((result): result is PromiseRejectedResult => result.status === "rejected");
      if (uploadFailure) throw uploadFailure.reason;
    }
    await queuedProgress;
    if (progressError) throw progressError;

    await input.onProgress?.(95);
    await input.onRenderInit?.(`compositor:${attemptId}`, bucket);
    invokeAttempted = true;
    const response = await lambdaClient.send(new InvokeCommand({
      FunctionName: functionName,
      InvocationType: "RequestResponse",
      Payload: Buffer.from(JSON.stringify({
        projectId: input.projectId,
        exportId: input.exportId,
        userId: input.userId,
        attemptId,
        durationSeconds: input.durationSeconds,
        overlayCount: input.overlayPaths.length,
      })),
    }));
    const payload = response.Payload ? Buffer.from(response.Payload).toString("utf8") : "";
    if (response.FunctionError) {
      let detail = "The FFmpeg compositor Lambda failed.";
      try {
        const error = JSON.parse(payload) as { errorMessage?: string; message?: string };
        detail = error.errorMessage || error.message || detail;
      } catch { /* Keep the generic compositor error for non-JSON function responses. */ }
      throw new Error(detail);
    }
    let result: { ok?: boolean; bucket?: string; outputKey?: string; bytes?: number; durationSeconds?: number; width?: number; height?: number; videoCodec?: string; hasAudio?: boolean };
    try { result = JSON.parse(payload) as typeof result; }
    catch { throw new Error("The FFmpeg compositor Lambda returned an invalid response."); }
    if (result.ok !== true || result.bucket !== bucket || result.outputKey !== temporaryOutputKey ||
        !Number.isSafeInteger(result.bytes) || result.bytes! <= 0 || result.bytes! > 1024 ** 3 ||
        !Number.isFinite(result.durationSeconds) || Math.abs(result.durationSeconds! - input.durationSeconds) > 0.25 ||
        !Number.isInteger(result.width) || result.width !== baseValidation.width || !Number.isInteger(result.height) || result.height !== baseValidation.height ||
        result.videoCodec !== "h264" || result.hasAudio !== baseValidation.hasAudio) {
      throw new Error("The FFmpeg compositor Lambda returned an invalid export location or size.");
    }
    const stagedOutput = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: temporaryOutputKey }));
    if (stagedOutput.ContentType !== "video/mp4" || stagedOutput.ContentLength !== result.bytes) {
      throw new Error("The FFmpeg compositor's uploaded MP4 does not match its validated output metadata.");
    }
    await input.onProgress?.(98);
    await client.send(new CopyObjectCommand({ Bucket: bucket, Key: outputKey, CopySource: `${bucket}/${temporaryOutputKey}` }));
    const publishedOutput = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: outputKey }));
    if (publishedOutput.ContentType !== "video/mp4" || publishedOutput.ContentLength !== result.bytes) {
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: outputKey })).catch(() => undefined);
      throw new Error("The published editor MP4 does not match its validated output metadata.");
    }
    try {
      await client.send(new HeadObjectCommand({ Bucket: bucket, Key: `${prefix}/cancel.json` }));
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: outputKey })).catch(() => undefined);
      throw new Error("Editor export was cancelled.");
    } catch (error) {
      const status = error && typeof error === "object" ? (error as { $metadata?: { httpStatusCode?: number }; name?: string }) : null;
      if (status?.$metadata?.httpStatusCode !== 404 && status?.name !== "NotFound" && status?.name !== "NoSuchKey") throw error;
    }
    await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: temporaryOutputKey })).catch((error) => {
      console.error("Could not remove temporary editor composite output:", error);
    });
    await input.onProgress?.(99);
    return { bucket, outputKey };
  } finally {
    if (!invokeAttempted) {
      await Promise.all(keys.map((Key) => client.send(new DeleteObjectCommand({ Bucket: bucket, Key })).catch((error) => {
        console.error("Could not delete temporary editor render input:", error);
      })));
    }
    lambda?.destroy();
    client.destroy();
  }
}
