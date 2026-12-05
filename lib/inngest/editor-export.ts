import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { NonRetriableError } from "inngest";
import { z } from "zod";
import { getEditorAnimationRenderGroups, getEditorDurationInFrames, normalizeEditorDocument, referencedEditorMediaIds } from "@/lib/editor/document";
import { compositeEditorLayers } from "@/lib/editor/compositor";
import { assertEditorCompositorConfigured, compositeEditorLayersOnLambda } from "@/lib/editor/lambda-compositor";
import { getEditorAnimationEngineAdapter } from "@/lib/editor/animation-engine-adapters";
import { getEditorAnimationCacheKey } from "@/lib/editor/animation-cache";
import { validateEditorAnimationLayer } from "@/lib/editor/validate-video-output";
import { assertHyperframesRenderConfigured, stopHyperframesLambdaRender } from "@/lib/hyperframes/lambda-render";
import { assertRemotionLambdaConfigured, cancelEditorProjectRender, deleteEditorProjectRender, startEditorProjectRenderOnLambda } from "@/lib/remotion/lambda";
import { workerDatabase } from "@/lib/supabase/worker";
import { clipStorage } from "@/lib/clipping/server";
import { getEditorFontDataUrls } from "@/lib/hyperframes/editor-fonts";
import { inngest } from "./client";

const snapshotSchema = z.object({
  title: z.string().min(1).max(200),
  document: z.unknown(),
  media: z.array(z.object({ id: z.string().uuid(), storageKey: z.string().min(1).max(1024) })).max(100),
  durationInFrames: z.number().int().positive().max(70 * 120),
});

const maxCachedAnimationBytes = 1024 ** 3;

function isMissingS3Object(error: unknown) {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { name?: string; $metadata?: { httpStatusCode?: number } };
  return candidate.$metadata?.httpStatusCode === 404 || candidate.name === "NotFound" || candidate.name === "NoSuchKey";
}

async function restoreCachedAnimationLayer({ client, bucket, key, targetPath }: {
  client: ReturnType<typeof clipStorage>["client"];
  bucket: string;
  key: string;
  targetPath: string;
}) {
  try {
    const metadata = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    if (!Number.isSafeInteger(metadata.ContentLength) || metadata.ContentLength! <= 0 || metadata.ContentLength! > maxCachedAnimationBytes || metadata.ContentType !== "video/quicktime") return false;
    const cached = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    if (!cached.Body) return false;
    await pipeline(cached.Body as NodeJS.ReadableStream, createWriteStream(targetPath, { flags: "wx" }));
    const restoredFile = await stat(targetPath);
    if (!restoredFile.isFile() || restoredFile.size !== metadata.ContentLength) {
      await rm(targetPath, { force: true });
      return false;
    }
    return true;
  } catch (error) {
    await rm(targetPath, { force: true }).catch(() => undefined);
    if (!isMissingS3Object(error)) console.warn("Could not read a cached editor animation layer; rendering it again:", error);
    return false;
  }
}

async function cacheAnimationLayer({ client, bucket, key, sourcePath }: {
  client: ReturnType<typeof clipStorage>["client"];
  bucket: string;
  key: string;
  sourcePath: string;
}) {
  try {
    const file = await stat(sourcePath);
    if (!file.isFile() || file.size <= 0 || file.size > maxCachedAnimationBytes) return;
    const upload = new Upload({
      client,
      params: { Bucket: bucket, Key: key, Body: createReadStream(sourcePath), ContentLength: file.size, ContentType: "video/quicktime" },
      queueSize: 1,
      partSize: 64 * 1024 * 1024,
      leavePartsOnError: false,
    });
    await upload.done();
  } catch (error) {
    console.warn("Could not cache an editor animation layer; export will continue:", error);
  }
}

export const exportEditorVideo = inngest.createFunction({
  id: "export-editor-video-with-remotion-lambda",
  retries: 1,
  concurrency: { limit: 1, key: "event.data.projectId" },
  idempotency: "event.data.exportId",
  cancelOn: [{ event: "editor/video-export.cancelled", if: "async.data.exportId == event.data.exportId" }],
  onFailure: async ({ event, error }) => {
    const payload = event.data.event?.data as { exportId?: string; userId?: string } | undefined;
    if (!payload?.exportId || !payload.userId) return;
    const { error: databaseError } = await workerDatabase().rpc("refund_editor_video_export", {
      target_export_id: payload.exportId,
      failure_message: `Editor video render failed: ${error.message}`.slice(0, 800),
    });
    if (databaseError) throw databaseError;
    const outputKey = `editor-exports/${payload.userId}/${String(payload.exportId)}.mp4`;
    const { bucket, client } = clipStorage();
    try {
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: outputKey })).catch((cleanupError) => console.error("Could not remove failed editor S3 export:", cleanupError));
    } finally {
      client.destroy();
    }
  },
}, { event: "editor/video-export.requested" }, async ({ event, step }) => {
  const exportId = String(event.data.exportId);
  const projectId = String(event.data.projectId);
  const userId = String(event.data.userId);

  const loaded = await step.run("load-and-validate-export-snapshot", async () => {
    const db = workerDatabase();
    const [jobResult, projectResult] = await Promise.all([
      db.from("editor_video_exports").select("id,user_id,project_id,status,snapshot,render_id,output_bucket").eq("id", exportId).single(),
      db.from("editor_projects").select("id,user_id").eq("id", projectId).single(),
    ]);
    if (jobResult.error || projectResult.error) throw jobResult.error || projectResult.error;
    const job = jobResult.data;
    if (job.user_id !== userId || job.project_id !== projectId || projectResult.data.user_id !== userId) {
      throw new NonRetriableError("Editor export ownership did not match.");
    }
    if (job.status === "completed") return { alreadyComplete: true as const };
    if (!(["queued", "rendering"] as string[]).includes(job.status)) throw new NonRetriableError("This editor export is no longer active.");
    const parsed = snapshotSchema.safeParse(job.snapshot);
    if (!parsed.success) throw new NonRetriableError("The saved editor export snapshot is invalid.");
    const document = normalizeEditorDocument(parsed.data.document);
    if (!document.clips.length) throw new NonRetriableError("The editor timeline has no renderable media clips.");
    const expectedDuration = getEditorDurationInFrames(document);
    if (expectedDuration !== parsed.data.durationInFrames) throw new NonRetriableError("The editor export duration does not match its timeline.");
    if (parsed.data.durationInFrames > 70 * document.frame.fps) throw new NonRetriableError("Editor exports are limited to the first 70 seconds.");
    const mediaById = new Map(parsed.data.media.map((item) => [item.id, item.storageKey]));
    const referencedIds = referencedEditorMediaIds(document);
    const referencedAssets = document.assets.filter((asset) => referencedIds.includes(asset.id));
    if (referencedAssets.length !== referencedIds.length || referencedAssets.some((asset) => mediaById.get(asset.id) !== asset.key)) throw new NonRetriableError("The editor export is missing a media file.");
    const { data: mediaRows, error: mediaError } = await db.from("media").select("id,storage_key")
      .eq("project_id", projectId).eq("user_id", userId).in("id", referencedIds);
    if (mediaError) throw mediaError;
    const currentKeys = new Map((mediaRows ?? []).map((media) => [media.id, media.storage_key]));
    if (referencedAssets.some((asset) => currentKeys.get(asset.id) !== asset.key || !asset.key.startsWith(`editor/${userId}/${projectId}/${asset.id}/`))) {
      throw new NonRetriableError("An editor media file was removed or changed before rendering.");
    }
    const animationGroups = getEditorAnimationRenderGroups(document.overlays);
    try {
      if (animationGroups.length > 24) {
        throw new Error("This export has too many engine switches between animation layers. Group layers by engine, then retry.");
      }
      assertRemotionLambdaConfigured();
      if (animationGroups.some((group) => group.engine === "hyperframes")) assertHyperframesRenderConfigured(document.frame.fps);
      assertEditorCompositorConfigured(animationGroups.length > 0);
      for (const group of animationGroups) {
        getEditorAnimationEngineAdapter(group.engine).validate({ document, durationInFrames: parsed.data.durationInFrames, lane: group });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "The editor render configuration or animation source is invalid.";
      throw new NonRetriableError(`Editor export preflight failed before rendering: ${message}`);
    }
    const { error: updateError } = await db.from("editor_video_exports").update({ status: "rendering", progress: 1, error: null, updated_at: new Date().toISOString() })
      .eq("id", exportId).eq("user_id", userId).in("status", ["queued", "rendering"]);
    if (updateError) throw updateError;
    return {
      alreadyComplete: false as const,
      title: parsed.data.title,
      document,
      media: parsed.data.media,
      durationInFrames: parsed.data.durationInFrames,
    };
  });
  if (loaded.alreadyComplete) return { exportId, status: "completed", reused: true };

  const output = await step.run("render-remotion-hyperframes-and-ffmpeg-composite", async () => {
    const db = workerDatabase();
    const { bucket, client } = clipStorage();
    const renderDir = await mkdtemp(join(tmpdir(), "aivid-editor-export-"));
    try {
    const lanes = getEditorAnimationRenderGroups(loaded.document.overlays);
    if (lanes.length > 24) throw new NonRetriableError("This export has too many engine switches between animation layers. Group layers by engine, then retry.");
    const fontSources = lanes.some((lane) => lane.engine === "hyperframes")
      ? await getEditorFontDataUrls({ userId, projectId, document: loaded.document })
      : {};
    const updateProgress = async (progress: number) => {
      const bounded = Math.max(1, Math.min(99, Math.round(progress)));
      const { data, error } = await db.from("editor_video_exports").update({ progress: bounded, updated_at: new Date().toISOString() })
        .eq("id", exportId).eq("user_id", userId).in("status", ["queued", "rendering"]).lt("progress", bounded).select("id").maybeSingle();
      if (error) throw error;
      if (!data) {
        const { data: current, error: statusError } = await db.from("editor_video_exports").select("status,render_id,output_bucket").eq("id", exportId).eq("user_id", userId).maybeSingle();
        if (statusError) throw statusError;
        if (!current || current.status === "cancelled") {
          if (current?.render_id?.startsWith("hyperframes:") && current.output_bucket) {
            await stopHyperframesLambdaRender(current.render_id.slice("hyperframes:".length)).catch(() => undefined);
          } else if (current?.render_id && current.output_bucket) {
            await cancelEditorProjectRender(current.render_id, current.output_bucket);
          }
          throw new NonRetriableError("This editor export was cancelled.");
        }
      }
    };
    const recordRender = async (engine: "remotion" | "hyperframes" | "compositor", renderId: string, bucketName: string) => {
      const stopRender = async () => {
        if (engine === "hyperframes") await stopHyperframesLambdaRender(renderId).catch(() => undefined);
        else if (engine === "remotion") await cancelEditorProjectRender(renderId, bucketName);
      };
      const { data, error } = await db.from("editor_video_exports").update({
        render_id: engine === "hyperframes" || engine === "compositor" ? `${engine}:${renderId}` : renderId,
        output_bucket: bucketName,
        updated_at: new Date().toISOString(),
      }).eq("id", exportId).eq("user_id", userId).in("status", ["queued", "rendering"]).select("id").maybeSingle();
      if (error) {
        await stopRender();
        throw error;
      }
      if (!data) {
        await stopRender();
        throw new NonRetriableError("This editor export was cancelled.");
      }
    };
    const getSignedMedia = () => Promise.all(loaded.media.map(async (item) => ({
      id: item.id,
      url: await getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: item.storageKey }), { expiresIn: 3600 }),
    })));
    const readAndDeleteLambdaOutput = async (render: { renderId: string; bucketName: string; outputKey: string }, targetPath: string) => {
      try {
        const stored = await client.send(new GetObjectCommand({ Bucket: render.bucketName, Key: render.outputKey }));
        if (!stored.Body) throw new Error("Remotion Lambda returned an empty editor render.");
        await pipeline(stored.Body as NodeJS.ReadableStream, createWriteStream(targetPath, { flags: "wx" }));
      } finally {
        await client.send(new DeleteObjectCommand({ Bucket: render.bucketName, Key: render.outputKey })).catch(() => undefined);
        await deleteEditorProjectRender(render.renderId, render.bucketName);
      }
    };
    const baseRender = await startEditorProjectRenderOnLambda({
      projectId,
      exportId,
      title: loaded.title,
      document: loaded.document,
      media: await getSignedMedia(),
      durationInFrames: loaded.durationInFrames,
      overlayIds: [],
      includeMedia: true,
      outputFormat: "mp4",
      onInit: (renderId, bucketName) => recordRender("remotion", renderId, bucketName),
      onProgress: (progress) => updateProgress(progress * 0.42),
    });
    const basePath = join(renderDir, "base.mp4");
    await readAndDeleteLambdaOutput(baseRender, basePath);
    const overlayPaths: string[] = [];
    for (const [index, lane] of lanes.entries()) {
      const laneProgress = (progress: number) => updateProgress(44 + ((index + progress / 100) / Math.max(1, lanes.length)) * 45);
      const targetPath = join(renderDir, `layer-${index}.mov`);
      const adapter = getEditorAnimationEngineAdapter(lane.engine);
      adapter.validate({ document: loaded.document, durationInFrames: loaded.durationInFrames, lane });
      const cacheEnabled = process.env.NODE_ENV === "production";
      let cacheKey: string | null = null;
      if (cacheEnabled) {
        try {
          cacheKey = getEditorAnimationCacheKey({
            userId,
            document: loaded.document,
            durationInFrames: loaded.durationInFrames,
            lane,
            rendererVersion: process.env.EDITOR_RENDERER_CACHE_VERSION || process.env.VERCEL_GIT_COMMIT_SHA || "editor-alpha-v1",
          });
        } catch (error) {
          console.warn("Could not fingerprint this editor animation layer; rendering without cache:", error);
        }
      }
      let cacheHit = cacheKey ? await restoreCachedAnimationLayer({ client, bucket, key: cacheKey, targetPath }) : false;
      const layerExpectation = {
        durationSeconds: loaded.durationInFrames / loaded.document.frame.fps,
        width: loaded.document.frame.width,
        height: loaded.document.frame.height,
      };
      if (cacheHit) {
        try {
          await validateEditorAnimationLayer(targetPath, layerExpectation);
        } catch (error) {
          console.warn("An editor animation cache entry failed validation; rendering the layer again:", error);
          if (cacheKey) await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: cacheKey })).catch(() => undefined);
          await rm(targetPath, { force: true });
          cacheHit = false;
        }
      }
      if (cacheHit) {
        await laneProgress(100);
      } else {
        await adapter.renderLayer({
          userId,
          projectId,
          exportId,
          title: loaded.title,
          document: loaded.document,
          media: lane.engine === "remotion" ? await getSignedMedia() : [],
          fontSources,
          durationInFrames: loaded.durationInFrames,
          lane,
          targetPath,
          onRenderInit: recordRender,
          onProgress: laneProgress,
        });
        await validateEditorAnimationLayer(targetPath, layerExpectation);
        if (cacheKey) await cacheAnimationLayer({ client, bucket, key: cacheKey, sourcePath: targetPath });
      }
      overlayPaths.push(targetPath);
    }
    await updateProgress(92);
    const durationSeconds = loaded.durationInFrames / loaded.document.frame.fps;
    const outputKey = `editor-exports/${userId}/${exportId}.mp4`;
    const lambdaComposite = overlayPaths.length > 0 ? await compositeEditorLayersOnLambda({
      basePath,
      overlayPaths,
      projectId,
      exportId,
      userId,
      durationSeconds,
      onRenderInit: (renderId, bucketName) => recordRender("compositor", renderId, bucketName),
      onProgress: updateProgress,
    }) : null;
    if (lambdaComposite) return { outputBucket: lambdaComposite.bucket, outputKey: lambdaComposite.outputKey };

    const mp4 = await compositeEditorLayers({ basePath, overlayPaths, durationSeconds });
    await client.send(new PutObjectCommand({ Bucket: bucket, Key: outputKey, Body: mp4, ContentType: "video/mp4" }));
    await updateProgress(99);
    return { outputBucket: bucket, outputKey };
    } finally {
      await rm(renderDir, { recursive: true, force: true }).catch(() => undefined);
      client.destroy();
    }
  });

  await step.run("save-editor-export-result", async () => {
    const { data, error } = await workerDatabase().rpc("complete_editor_video_export", {
      target_export_id: exportId,
      target_user_id: userId,
      completed_render_id: `composite:${exportId}`,
      completed_bucket: output.outputBucket,
      completed_key: output.outputKey,
    });
    if (error) throw error;
    if (!data) throw new NonRetriableError("The export was not active when rendering completed.");
  });
  return { exportId, status: "completed", renderId: `composite:${exportId}`, outputBucket: output.outputBucket };
});
