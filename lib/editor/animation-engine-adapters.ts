import "server-only";

import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { DeleteObjectCommand, GetObjectCommand } from "@aws-sdk/client-s3";
import { createWriteStream } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { resolveHeadlessShellPath } from "@hyperframes/engine";
import { getEditorDurationInFrames, getEditorOverlayEngine, type EditorAnimationRenderGroup, type EditorDocument } from "@/lib/editor/document";
import { editorAnimationPreviewAdapters } from "@/lib/editor/animation-preview-adapters";
import { validateCode } from "@/lib/code-clips/validate";
import { createEditorHyperframesComposition } from "@/lib/hyperframes/editor-composition";
import { validateHyperframesAnimation } from "@/lib/hyperframes/custom-animation";
import { renderHyperframesLayerOnLambda } from "@/lib/hyperframes/lambda-render";
import { extractHyperframesFrames, renderHyperframesComposition, renderHyperframesStillFrames } from "@/lib/hyperframes/render";
import { deleteEditorProjectRender, renderEditorOverlayFrames, startEditorProjectRenderOnLambda } from "@/lib/remotion/lambda";
import { clipStorage } from "@/lib/clipping/server";

export type EditorAnimationEngine = "remotion" | "hyperframes";

export type EditorAnimationRenderInput = {
  userId: string;
  projectId: string;
  exportId: string;
  title: string;
  document: EditorDocument;
  media: Array<{ id: string; url: string }>;
  fontSources?: Record<string, string>;
  durationInFrames: number;
  lane: EditorAnimationRenderGroup;
  targetPath: string;
  onRenderInit?: (engine: EditorAnimationEngine, renderId: string, bucketName: string) => Promise<void>;
  onProgress?: (progress: number) => Promise<void>;
};

export type EditorAnimationEngineAdapter = {
  engine: EditorAnimationEngine;
  preview: (typeof editorAnimationPreviewAdapters)[EditorAnimationEngine];
  capabilities: {
    browserPreview: true;
    timelineSeek: true;
    transparentVideoOutput: true;
    mcpReviewFrames: true;
  };
  validate: (input: Pick<EditorAnimationRenderInput, "document" | "durationInFrames" | "lane">) => void;
  renderLayer: (input: EditorAnimationRenderInput) => Promise<void>;
  renderReviewFrames: (input: Pick<EditorAnimationRenderInput, "userId" | "projectId" | "document" | "lane" | "media" | "fontSources"> & { frames: number[] }) => Promise<Array<{ frame: number; png: string }>>;
};

function validateLane(engine: EditorAnimationEngine, { document, durationInFrames, lane }: Pick<EditorAnimationRenderInput, "document" | "durationInFrames" | "lane">, maxDurationSeconds = 70) {
  if (lane.engine !== engine || lane.items.length === 0) throw new Error(`Invalid ${engine} animation render group.`);
  if (!Number.isInteger(durationInFrames) || durationInFrames < 1 || durationInFrames > maxDurationSeconds * document.frame.fps) {
    throw new Error(`Animation render group duration is outside the ${maxDurationSeconds}-second limit.`);
  }
  if (lane.items.some((overlay) => !document.overlays.some((candidate) => candidate.id === overlay.id && getEditorOverlayEngine(candidate) === engine))) {
    throw new Error(`The ${engine} animation render group does not match its saved document snapshot.`);
  }
  for (const overlay of lane.items) {
    if (engine === "hyperframes" && overlay.hyperframes?.template === "custom-code") {
      validateHyperframesAnimation({ ...overlay.hyperframes, durationSeconds: overlay.durationInFrames / document.frame.fps });
    }
    if (engine === "remotion" && overlay.code) {
      const issue = validateCode(overlay.code);
      if (issue) throw new Error(`Remotion animation ${overlay.name} is invalid at line ${issue.line}, column ${issue.column}: ${issue.message}`);
    }
  }
};

function validateReviewLane(engine: EditorAnimationEngine, input: Pick<EditorAnimationRenderInput, "document" | "lane">) {
  const durationInFrames = getEditorDurationInFrames(input.document);
  validateLane(engine, { ...input, durationInFrames }, 1800);
}

const capabilities = {
  browserPreview: true,
  timelineSeek: true,
  transparentVideoOutput: true,
  mcpReviewFrames: true,
} as const;

const hyperframesAdapter: EditorAnimationEngineAdapter = {
  engine: "hyperframes",
  preview: editorAnimationPreviewAdapters.hyperframes,
  capabilities,
  validate: (input) => validateLane("hyperframes", input),
  async renderLayer(input) {
    validateLane("hyperframes", input);
    const html = await createEditorHyperframesComposition({
      document: input.document,
      mediaSources: {},
      fontSources: input.fontSources,
      overlayIds: input.lane.items.map((overlay) => overlay.id),
      includeMedia: false,
      transparentBackground: true,
    });
    const renderedOnLambda = await renderHyperframesLayerOnLambda({
      html,
      fps: input.document.frame.fps,
      width: input.document.frame.width,
      height: input.document.frame.height,
      exportId: input.exportId,
      laneId: input.lane.items[0].id,
      targetPath: input.targetPath,
      onInit: async (executionArn, bucketName) => input.onRenderInit?.("hyperframes", executionArn, bucketName),
      onProgress: input.onProgress,
    });
    if (!renderedOnLambda) {
      await renderHyperframesComposition({ html, fps: input.document.frame.fps, format: "mov", saveTo: input.targetPath, onProgress: input.onProgress });
    }
  },
  async renderReviewFrames(input) {
    validateReviewLane("hyperframes", input);
    const html = await createEditorHyperframesComposition({
      document: input.document,
      mediaSources: {},
      fontSources: input.fontSources,
      overlayIds: input.lane.items.map((overlay) => overlay.id),
      includeMedia: false,
      transparentBackground: true,
    });
    const browserPath = resolveHeadlessShellPath();
    if (browserPath && existsSync(browserPath)) {
      return renderHyperframesStillFrames({
        html,
        fps: input.document.frame.fps,
        width: input.document.frame.width,
        height: input.document.frame.height,
        frames: input.frames,
      });
    }
    const directory = await mkdtemp(join(tmpdir(), "aivid-hyperframes-review-"));
    const layerPath = join(directory, "review.mov");
    try {
      const renderedOnLambda = await renderHyperframesLayerOnLambda({
        html,
        fps: input.document.frame.fps,
        width: input.document.frame.width,
        height: input.document.frame.height,
        exportId: randomUUID(),
        laneId: input.lane.items[0].id,
        targetPath: layerPath,
      });
      const video = renderedOnLambda
        ? await readFile(layerPath)
        : await renderHyperframesComposition({ html, fps: input.document.frame.fps, format: "mov" });
      const images = await extractHyperframesFrames(video, input.frames.map((frame) => Math.max(0, frame / input.document.frame.fps)), "png");
      return images.map((image, index) => ({ frame: input.frames[index], png: image.png }));
    } finally {
      await rm(directory, { recursive: true, force: true }).catch(() => undefined);
    }
  },
};

const remotionAdapter: EditorAnimationEngineAdapter = {
  engine: "remotion",
  preview: editorAnimationPreviewAdapters.remotion,
  capabilities,
  validate: (input) => validateLane("remotion", input),
  async renderLayer(input) {
    validateLane("remotion", input);
    const rendered = await startEditorProjectRenderOnLambda({
      projectId: input.projectId,
      exportId: input.exportId,
      title: input.title,
      document: input.document,
      media: input.media,
      durationInFrames: input.durationInFrames,
      overlayIds: input.lane.items.map((overlay) => overlay.id),
      includeMedia: false,
      transparentBackground: true,
      outputFormat: "mov",
      onInit: async (renderId, bucketName) => input.onRenderInit?.("remotion", renderId, bucketName),
      onProgress: input.onProgress,
    });
    const { client } = clipStorage();
    try {
      const object = await client.send(new GetObjectCommand({ Bucket: rendered.bucketName, Key: rendered.outputKey }));
      if (!object.Body) throw new Error("Remotion Lambda returned an empty animation layer.");
      await pipeline(object.Body as NodeJS.ReadableStream, createWriteStream(input.targetPath, { flags: "wx" }));
    } finally {
      await client.send(new DeleteObjectCommand({ Bucket: rendered.bucketName, Key: rendered.outputKey })).catch(() => undefined);
      await deleteEditorProjectRender(rendered.renderId, rendered.bucketName);
    }
  },
  renderReviewFrames(input) {
    validateReviewLane("remotion", input);
    return renderEditorOverlayFrames({ projectId: input.projectId, document: input.document, media: input.media, frames: input.frames, overlayIds: input.lane.items.map((overlay) => overlay.id) });
  },
};

const adapters: Record<EditorAnimationEngine, EditorAnimationEngineAdapter> = {
  remotion: remotionAdapter,
  hyperframes: hyperframesAdapter,
};

export function getEditorAnimationEngineAdapter(engine: EditorAnimationEngine) {
  return adapters[engine];
}
