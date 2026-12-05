import "server-only";

import { createHash } from "node:crypto";
import type { EditorAnimationRenderGroup, EditorDocument } from "@/lib/editor/document";

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value)
      .filter(([, item]) => item !== undefined)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => [key, stableValue(item)]));
  }
  return value;
}

export function getEditorAnimationCacheKey({ userId, document, durationInFrames, lane, rendererVersion }: {
  userId: string;
  document: EditorDocument;
  durationInFrames: number;
  lane: EditorAnimationRenderGroup;
  rendererVersion: string;
}) {
  if (!/^user_[A-Za-z0-9_-]{1,120}$/.test(userId)) throw new Error("The animation cache owner ID is invalid.");
  if (!Number.isInteger(durationInFrames) || durationInFrames < 1 || durationInFrames > 70 * document.frame.fps) {
    throw new Error("The animation cache duration is outside the editor export limit.");
  }
  const referencedImageIds = new Set(lane.items.flatMap((overlay) => (overlay.paramsSchema ?? [])
    .filter((parameter) => parameter.type === "image")
    .map((parameter) => overlay.params?.[parameter.key])
    .filter((assetId): assetId is string => typeof assetId === "string")));
  const imageAssets = document.assets.filter((asset) => referencedImageIds.has(asset.id))
    .map(({ id, key, size, contentType, createdAt }) => ({ id, key, size, contentType, createdAt }));
  if (imageAssets.length !== referencedImageIds.size) throw new Error("An animation cache image asset is missing from the editor snapshot.");

  const fingerprint = createHash("sha256").update(JSON.stringify(stableValue({
    schema: "editor-transparent-animation-v1",
    rendererVersion,
    engine: lane.engine,
    frame: document.frame,
    durationInFrames,
    overlays: lane.items,
    imageAssets,
  }))).digest("hex");
  return `editor-animation-cache/${userId}/${fingerprint}.mov`;
}
