"use client";

import { Audio, Img, Sequence, Video } from "remotion";
import { AbsoluteFill } from "remotion";
import type { EditorAsset, EditorClip, EditorDocument } from "@/lib/editor/document";
import { editorAssetKind, getEditorChromaFilterSvg, getEditorClipColorFilter, getEditorClipGreenScreen, getEditorClipPresentation } from "@/lib/editor/document";

export type EditorCompositionProps = {
  document: EditorDocument;
  assets: Array<EditorAsset & { previewUrl: string }>;
  localSources: Record<string, string>;
};

export function EditorComposition({ document, assets, localSources }: EditorCompositionProps) {
  const trackOrder = new Map(document.tracks.map((track, index) => [track.id, index]));
  const clips = [...document.clips].sort((a, b) => (trackOrder.get(a.trackId) ?? 0) - (trackOrder.get(b.trackId) ?? 0));
  const chromaFilters = clips.filter((clip) => clip.greenScreen?.enabled).map(getEditorChromaFilterSvg).join("");
  return <AbsoluteFill style={{ backgroundColor: "#08090c", overflow: "hidden" }}>
    {chromaFilters && <svg aria-hidden="true" width="0" height="0" style={{ position: "absolute" }}><defs dangerouslySetInnerHTML={{ __html: chromaFilters }} /></svg>}
    {clips.map((clip) => {
      const asset = assets.find((item) => item.id === clip.assetId);
      if (!asset) return null;
      const src = localSources[asset.id] ?? asset.previewUrl;
      const greenScreen = getEditorClipGreenScreen(clip);
      const backgroundAsset = greenScreen.enabled && editorAssetKind(asset) === "video" && greenScreen.backgroundAssetId
        ? assets.find((item) => item.id === greenScreen.backgroundAssetId)
        : undefined;
      const backgroundSrc = backgroundAsset ? localSources[backgroundAsset.id] ?? backgroundAsset.previewUrl : undefined;
      return <Sequence key={clip.id} name={clip.name ?? asset.name} from={clip.startFrame} durationInFrames={clip.durationInFrames} premountFor={document.frame.fps}>
        <EditorCompositionClip clip={clip} asset={asset} src={src} greenScreen={greenScreen} backgroundAsset={backgroundAsset} backgroundSrc={backgroundSrc} />
      </Sequence>;
    })}
  </AbsoluteFill>;
}

function EditorCompositionClip({ clip, asset, src, greenScreen, backgroundAsset, backgroundSrc }: {
  clip: EditorClip;
  asset: EditorAsset;
  src: string;
  greenScreen: ReturnType<typeof getEditorClipGreenScreen>;
  backgroundAsset?: EditorAsset;
  backgroundSrc?: string;
}) {
  const kind = editorAssetKind(asset);
  const { transform, fit, radius } = getEditorClipPresentation(clip);
  if (kind === "audio") return <Audio src={src} startFrom={clip.trimStartFrame} playbackRate={clip.playbackRate ?? 1} volume={clip.volume ?? 1} />;

  const style: React.CSSProperties = {
    position: "absolute", left: `${transform.x}%`, top: `${transform.y}%`, width: `${transform.width}%`, height: `${transform.height}%`,
    objectFit: fit, objectPosition: "center", opacity: transform.opacity,
    transform: `scale(${transform.scale}) rotate(${transform.rotation}deg)`, transformOrigin: "center",
    borderRadius: `${radius}px`, overflow: "hidden", filter: getEditorClipColorFilter(clip),
  };
  if (kind === "image") return <Img src={src} style={style} />;
  if (!greenScreen.enabled) return <Video src={src} startFrom={clip.trimStartFrame} playbackRate={clip.playbackRate ?? 1} volume={clip.volume ?? 1} style={style} />;

  const backgroundStyle: React.CSSProperties = {
    position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover",
    objectPosition: `${greenScreen.backgroundPosition.x}% ${greenScreen.backgroundPosition.y}%`,
  };
  return <>
    {backgroundSrc && backgroundAsset
      ? editorAssetKind(backgroundAsset) === "image"
        ? <Img src={backgroundSrc} style={backgroundStyle} />
        : <Video src={backgroundSrc} muted style={backgroundStyle} />
      : <AbsoluteFill style={{ backgroundColor: greenScreen.backgroundColor }} />}
    <Video src={src} startFrom={clip.trimStartFrame} playbackRate={clip.playbackRate ?? 1} volume={clip.volume ?? 1} style={style} />
  </>;
}
