import React from "react";
import { AbsoluteFill, Audio, Img, Sequence, Video, useCurrentFrame } from "remotion";
import type { EditorAsset, EditorDocument } from "@/lib/editor/document";
import { editorAssetKind, getEditorChromaFilterSvg, getEditorClipColorFilter, getEditorClipGreenScreen, getEditorClipPresentation, getEditorOverlayLanes } from "@/lib/editor/document";
import { EditorOverlayPreview } from "@/components/editor/editor-overlay-preview";
import "./editor-agent-frame.css";

export type EditorAgentFrameProps = {
  document: EditorDocument;
  media: Array<{ id: string; url: string }>;
  frameCount: number;
  overlayIds?: string[];
  includeMedia?: boolean;
  transparentBackground?: boolean;
};

export function EditorAgentFrame({ document, media, overlayIds, includeMedia = true, transparentBackground = false }: EditorAgentFrameProps) {
  const trackOrder = new Map(document.tracks.map((track, index) => [track.id, index]));
  const mediaUrls = new Map(media.map((item) => [item.id, item.url]));
  const overlayLayerOrder = new Map(getEditorOverlayLanes(document.overlays).flatMap((lane, layerIndex) => lane.items.map((overlay) => [overlay.id, layerIndex] as const)));
  const previewAssets = document.assets.flatMap((asset): Array<EditorAsset & { previewUrl: string }> => {
    const previewUrl = mediaUrls.get(asset.id);
    return previewUrl ? [{ ...asset, previewUrl }] : [];
  });

  const overlays = overlayIds ? document.overlays.filter((overlay) => overlayIds.includes(overlay.id)) : document.overlays;
  const chromaFilters = document.clips.filter((clip) => clip.greenScreen?.enabled).map(getEditorChromaFilterSvg).join("");
  return <AbsoluteFill className="editor-agent-frame" style={transparentBackground ? { "--editor-agent-background": "transparent" } as React.CSSProperties : undefined}>
    {chromaFilters && <svg aria-hidden="true" width="0" height="0" style={{ position: "absolute" }}><defs dangerouslySetInnerHTML={{ __html: chromaFilters }} /></svg>}
    {includeMedia && [...document.clips].sort((a, b) => (trackOrder.get(a.trackId) ?? 0) - (trackOrder.get(b.trackId) ?? 0)).map((clip) => {
      const asset = document.assets.find((item) => item.id === clip.assetId);
      const src = mediaUrls.get(clip.assetId);
      if (!asset || !src) return null;
      const kind = editorAssetKind(asset);
      const { transform, fit, radius } = getEditorClipPresentation(clip);
      const greenScreen = getEditorClipGreenScreen(clip);
      const backgroundAsset = greenScreen.backgroundAssetId ? document.assets.find((item) => item.id === greenScreen.backgroundAssetId) : undefined;
      const backgroundSrc = backgroundAsset ? mediaUrls.get(backgroundAsset.id) : undefined;
      const style: React.CSSProperties = {
        position: "absolute", left: `${transform.x}%`, top: `${transform.y}%`, width: `${transform.width}%`, height: `${transform.height}%`,
        objectFit: fit, opacity: transform.opacity,
        transform: `scale(${transform.scale}) rotate(${transform.rotation}deg)`, transformOrigin: "center", borderRadius: `${radius}px`, overflow: "hidden", filter: getEditorClipColorFilter(clip),
      };
      return <Sequence key={clip.id} from={clip.startFrame} durationInFrames={clip.durationInFrames}>
      {kind === "audio" ? <Audio src={src} startFrom={clip.trimStartFrame} playbackRate={clip.playbackRate ?? 1} volume={clip.volume ?? 1} /> : kind === "image" ? <Img src={src} style={style} /> : greenScreen.enabled ? <>
          {backgroundSrc && backgroundAsset
            ? editorAssetKind(backgroundAsset) === "image"
              ? <Img src={backgroundSrc} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover", objectPosition: `${greenScreen.backgroundPosition.x}% ${greenScreen.backgroundPosition.y}%` }} />
              : <Video src={backgroundSrc} muted style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover", objectPosition: `${greenScreen.backgroundPosition.x}% ${greenScreen.backgroundPosition.y}%` }} />
            : <AbsoluteFill style={{ backgroundColor: greenScreen.backgroundColor }} />}
          <Video src={src} startFrom={clip.trimStartFrame} playbackRate={clip.playbackRate ?? 1} volume={clip.volume ?? 1} style={style} />
        </> : <Video src={src} startFrom={clip.trimStartFrame} playbackRate={clip.playbackRate ?? 1} volume={clip.volume ?? 1} style={style} />}
      </Sequence>;
    })}
    {overlays.map((overlay) => <Sequence key={overlay.id} from={overlay.startFrame} durationInFrames={overlay.durationInFrames}>
      <AgentOverlayFrame overlay={overlay} assets={previewAssets} document={document} stackingOrder={overlayLayerOrder.get(overlay.id) ?? 0} />
    </Sequence>)}
  </AbsoluteFill>;
}

function AgentOverlayFrame({ overlay, assets, document, stackingOrder }: { overlay: EditorDocument["overlays"][number]; assets: Array<EditorAsset & { previewUrl: string }>; document: EditorDocument; stackingOrder: number }) {
  const localFrame = useCurrentFrame();
  return <div className="editor-agent-overlay" style={{ "--editor-overlay-elapsed": `-${(localFrame / document.frame.fps) * 1000}ms` } as React.CSSProperties}>
    <EditorOverlayPreview
      overlay={overlay}
      assets={assets}
      currentFrame={overlay.startFrame + localFrame}
      fps={document.frame.fps}
      selected={false}
      frameSize={document.frame}
      stackingOrder={stackingOrder}
      onSelect={() => undefined}
      onMove={() => undefined}
      hyperframesFallback
    />
  </div>;
}
