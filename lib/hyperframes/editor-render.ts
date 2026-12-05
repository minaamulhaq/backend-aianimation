import "server-only";

import { GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { EditorDocument } from "@/lib/editor/document";
import { getEditorAnimationRenderGroups } from "@/lib/editor/document";
import { compositeEditorPreviewFrame } from "@/lib/editor/compositor";
import { getEditorAnimationEngineAdapter } from "@/lib/editor/animation-engine-adapters";
import { renderEditorFrames } from "@/lib/remotion/lambda";
import { clipStorage } from "@/lib/clipping/server";
import { getEditorFontDataUrls } from "@/lib/hyperframes/editor-fonts";

export async function renderEditorDocumentFrames({ userId, projectId, document, media, frames }: {
  userId: string;
  projectId: string;
  document: EditorDocument;
  media: Array<{ id: string; storageKey: string }>;
  frames: number[];
}) {
  if (frames.length < 1 || frames.length > 4) throw new Error("Render between one and four preview frames per request.");
  const requestedFrames = [...new Set(frames)].sort((a, b) => a - b);
  const { bucket, client } = clipStorage();
  let signedMedia: Array<{ id: string; url: string }>;
  try {
    signedMedia = await Promise.all(media.map(async (item) => ({
      id: item.id,
      url: await getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: item.storageKey }), { expiresIn: 3600 }),
    })));
  } finally {
    client.destroy();
  }
  const baseFrames = await renderEditorFrames({ projectId, document, media: signedMedia, frames: requestedFrames, overlayIds: [] });
  const fontSources = await getEditorFontDataUrls({ userId, projectId, document });
  const overlaysByFrame = new Map(requestedFrames.map((frame) => [frame, [] as Uint8Array[]]));
  const lanes = getEditorAnimationRenderGroups(document.overlays);
  if (lanes.length > 24) throw new Error("This project has too many engine switches between animation layers to inspect at once.");
  for (const lane of lanes) {
    const adapter = getEditorAnimationEngineAdapter(lane.engine);
    const renderedFrames = await adapter.renderReviewFrames({ userId, projectId, document, lane, media: signedMedia, fontSources, frames: requestedFrames });
    for (const result of renderedFrames) overlaysByFrame.get(result.frame)?.push(Buffer.from(result.png, "base64"));
  }

  return Promise.all(baseFrames.map(async (base, index) => {
    const frame = requestedFrames[index];
    const composed = await compositeEditorPreviewFrame({ baseJpeg: Buffer.from(base.jpeg, "base64"), overlayPngs: overlaysByFrame.get(frame) ?? [] });
    return { frame, jpeg: composed.toString("base64") };
  }));
}
