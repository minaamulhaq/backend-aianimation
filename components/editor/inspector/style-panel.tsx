"use client";

import { AudioLines, Image as ImageIcon, Video } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { ScrubNumberField } from "@/components/editor/inspector/scrub-number-field";
import { EditorOverlayInspector } from "@/components/editor/editor-overlay-inspector";
import { editorAssetKind, getEditorClipColorGrade, getEditorClipGreenScreen, type EditorAsset, type EditorClip, type EditorOverlay } from "@/lib/editor/document";
import type { ElementPreset } from "@/lib/editor/presets";

type PreviewAsset = EditorAsset & { previewUrl: string };

type ClipStyleProps = {
  clip: EditorClip;
  asset: PreviewAsset;
  assets: PreviewAsset[];
  fps: number;
  onUpdate: (patch: Partial<EditorClip>) => void;
  onReplaceAsset: (assetId: string) => void;
};

type OverlayStyleProps = {
  overlay: EditorOverlay;
  assets: PreviewAsset[];
  fps: number;
  onOverlayChange: (patch: Partial<EditorOverlay>) => void;
  onOverlayStyleChange: (preset: ElementPreset) => void;
};

export function StylePanel(props: ClipStyleProps | OverlayStyleProps) {
  if ("overlay" in props) {
    return <EditorOverlayInspector overlay={props.overlay} assets={props.assets} fps={props.fps} onChange={props.onOverlayChange} onStyleChange={props.onOverlayStyleChange} />;
  }

  const { clip, asset, assets, fps, onUpdate, onReplaceAsset } = props;
  const kind = editorAssetKind(asset);
  const greenScreen = getEditorClipGreenScreen(clip);
  return (
    <section className="editor-clip-inspector" aria-label="Selected clip style">
      <h3 className="editor-inspector-section-title">SOURCE</h3>
      <div className="editor-source-card">
        <div className="editor-source-thumb">
          {asset.thumbnailDataUrl ? <img src={asset.thumbnailDataUrl} alt="" /> : kind === "image" ? <ImageIcon size={20} /> : kind === "audio" ? <AudioLines size={20} /> : <Video size={20} />}
        </div>
        <div className="editor-source-meta">
          <strong>{asset.name}</strong>
          <span>{kind[0].toUpperCase() + kind.slice(1)} · {asset.width && asset.height ? `${asset.width}×${asset.height} · ` : ""}{formatSize(asset.size)}</span>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger type="button" className="editor-source-replace" aria-label="Replace media source">Replace</DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="editor-source-menu">
            {assets.filter((item) => item.id !== asset.id && (editorAssetKind(item) === "audio") === (kind === "audio")).map((item) => (
              <DropdownMenuItem key={item.id} onSelect={() => onReplaceAsset(item.id)}>
                <span className="editor-source-option-icon">{editorAssetKind(item) === "audio" ? <AudioLines size={14} /> : editorAssetKind(item) === "image" ? <ImageIcon size={14} /> : <Video size={14} />}</span>
                <span className="editor-source-option-name">{item.name}</span>
              </DropdownMenuItem>
            ))}
            {assets.filter((item) => item.id !== asset.id && (editorAssetKind(item) === "audio") === (kind === "audio")).length === 0 && <DropdownMenuItem disabled>No other compatible media</DropdownMenuItem>}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <label className="editor-clip-field editor-name-row">
        <span>Name</span>
        <Input value={clip.name ?? asset.name} maxLength={120} aria-label="Clip name" onChange={(event) => onUpdate({ name: event.target.value })} />
      </label>

      {kind !== "audio" && <>
        <h3 className="editor-inspector-section-title">{kind === "image" ? "IMAGE" : "VIDEO"}</h3>
        <div className="editor-fit-row">
          <span>Fit</span>
          <div role="group" aria-label="Media fit" className="editor-fit-segment">
            {(["cover", "contain", "fill"] as const).map((fit) => (
              <button key={fit} type="button" aria-pressed={(clip.fit ?? "cover") === fit} onClick={() => onUpdate({ fit })}>
                {fit[0].toUpperCase() + fit.slice(1)}
              </button>
            ))}
          </div>
        </div>
        <h3 className="editor-inspector-section-title">COLOR</h3>
        {(["brightness", "contrast", "saturation"] as const).map((property) => (
          <ScrubNumberField
            key={property}
            label={property[0].toUpperCase() + property.slice(1)}
            value={Math.round(getEditorClipColorGrade(clip)[property] * 100)}
            min={property === "saturation" ? 0 : 25}
            max={200}
            step={1}
            unit="%"
            onCommit={(percent) => onUpdate({ colorGrade: { ...getEditorClipColorGrade(clip), [property]: percent / 100 } })}
          />
        ))}
        {kind === "video" && <>
          <h3 className="editor-inspector-section-title">GREEN SCREEN</h3>
          <div className="editor-fit-row">
            <span>Remove green background</span>
            <button type="button" aria-pressed={greenScreen.enabled} className={`editor-key-toggle ${greenScreen.enabled ? "is-on" : ""}`} onClick={() => onUpdate({ greenScreen: { ...greenScreen, enabled: !greenScreen.enabled } })}>{greenScreen.enabled ? "On" : "Off"}</button>
          </div>
          {greenScreen.enabled && <>
            <label className="editor-clip-field"><span>Key color</span><Input aria-label="Green screen key color" type="color" value={greenScreen.keyColor} onChange={(event) => onUpdate({ greenScreen: { ...greenScreen, keyColor: event.target.value } })} /></label>
            <label className="editor-clip-field"><span>Background color</span><Input aria-label="Green screen background color" type="color" value={greenScreen.backgroundColor} onChange={(event) => onUpdate({ greenScreen: { ...greenScreen, backgroundColor: event.target.value } })} /></label>
            <label className="editor-clip-field"><span>Background media</span><select aria-label="Green screen background media" value={greenScreen.backgroundAssetId ?? ""} onChange={(event) => onUpdate({ greenScreen: { ...greenScreen, backgroundAssetId: event.target.value || undefined } })}>
              <option value="">Use background color</option>
              {assets.filter((item) => item.id !== asset.id && ["video", "image"].includes(editorAssetKind(item))).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select></label>
            {greenScreen.backgroundAssetId && <>
              <ScrubNumberField label="Background X" value={greenScreen.backgroundPosition.x} min={0} max={100} unit="%" onCommit={(value) => onUpdate({ greenScreen: { ...greenScreen, backgroundPosition: { ...greenScreen.backgroundPosition, x: value } } })} />
              <ScrubNumberField label="Background Y" value={greenScreen.backgroundPosition.y} min={0} max={100} unit="%" onCommit={(value) => onUpdate({ greenScreen: { ...greenScreen, backgroundPosition: { ...greenScreen.backgroundPosition, y: value } } })} />
            </>}
            <ScrubNumberField label="Similarity" value={Math.round(greenScreen.similarity * 100)} min={2} max={70} unit="%" onCommit={(value) => onUpdate({ greenScreen: { ...greenScreen, similarity: value / 100 } })} />
            <ScrubNumberField label="Edge softness" value={Math.round(greenScreen.softness * 100)} min={2} max={45} unit="%" onCommit={(value) => onUpdate({ greenScreen: { ...greenScreen, softness: value / 100 } })} />
            <ScrubNumberField label="Spill suppression" value={Math.round(greenScreen.spill * 100)} min={0} max={100} unit="%" onCommit={(value) => onUpdate({ greenScreen: { ...greenScreen, spill: value / 100 } })} />
          </>}
        </>}
      </>}

      {kind !== "image" && <ScrubNumberField label="Starts at" value={clip.trimStartFrame / fps} min={0} max={Math.max(0, (asset.durationInFrames - Math.ceil(clip.durationInFrames * (clip.playbackRate ?? 1))) / fps)} step={0.1} decimals={1} unit="s" onCommit={(seconds) => {
        const trimStartFrame = Math.max(0, Math.min(asset.durationInFrames - Math.ceil(clip.durationInFrames * (clip.playbackRate ?? 1)), Math.round(seconds * fps)));
        onUpdate({ trimStartFrame });
      }} />}

      {kind !== "image" && <ScrubNumberField label="Playback speed" value={clip.playbackRate ?? 1} min={0.25} max={4} step={0.05} decimals={2} unit="×" onCommit={(playbackRate) => {
        const sourceFrames = clip.durationInFrames * (clip.playbackRate ?? 1);
        const durationInFrames = Math.max(1, Math.min(
          Math.round(sourceFrames / playbackRate),
          Math.floor((asset.durationInFrames - clip.trimStartFrame) / playbackRate),
        ));
        onUpdate({ playbackRate, durationInFrames });
      }} />}

      {kind !== "image" && <ScrubNumberField label="Volume" value={Math.round((clip.volume ?? 1) * 100)} min={0} max={100} unit="%" onCommit={(percent) => onUpdate({ volume: percent / 100 })} />}

      {kind !== "audio" && <ScrubNumberField label="Corner radius" value={clip.radius ?? 0} min={0} max={300} unit="px" onCommit={(radius) => onUpdate({ radius })} />}
    </section>
  );
}

function formatSize(size: number) {
  return size >= 1024 ** 3 ? `${(size / 1024 ** 3).toFixed(1)} GB` : `${Math.max(1, Math.round(size / 1024 ** 2))} MB`;
}
