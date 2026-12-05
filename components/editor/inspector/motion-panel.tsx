"use client";

import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ScrubNumberField } from "@/components/editor/inspector/scrub-number-field";
import { editorAssetKind, editorFrameToSeconds, editorSecondsToFrame, type EditorAsset, type EditorClip, type EditorOverlay } from "@/lib/editor/document";

type ClipMotionProps = {
  clip: EditorClip;
  asset: EditorAsset;
  fps: number;
  onUpdate: (patch: Partial<EditorClip>) => void;
};

type OverlayMotionProps = {
  overlay: EditorOverlay;
  fps: number;
  onOverlayChange: (patch: Partial<EditorOverlay>) => void;
};

export function MotionPanel(props: ClipMotionProps | OverlayMotionProps) {
  if ("overlay" in props) return <OverlayMotionPanel overlay={props.overlay} fps={props.fps} onChange={props.onOverlayChange} />;
  const { clip, asset, fps, onUpdate } = props;
  if (editorAssetKind(asset) === "audio") return <div className="editor-clip-inspector"><p className="editor-inspector-hint">Audio clips do not have canvas motion controls.</p></div>;

  const transform = { x: 0, y: 0, width: 100, height: 100, scale: 1, rotation: 0, opacity: 1, ...clip.transform };
  const updateTransform = (patch: Partial<typeof transform>) => onUpdate({ transform: { ...transform, ...patch } });
  return (
    <section className="editor-clip-inspector" aria-label="Selected clip motion">
      <h3 className="editor-inspector-section-title">POSITION</h3>
      <div className="editor-clip-transform-row editor-clip-transform-pair">
        <ScrubNumberField label="X" value={transform.x} min={-100} max={100} onCommit={(x) => updateTransform({ x })} />
        <ScrubNumberField label="Y" value={transform.y} min={-100} max={100} onCommit={(y) => updateTransform({ y })} />
      </div>
      <button type="button" className="editor-center-action" onClick={() => updateTransform({ x: 0, y: 0 })} disabled={transform.x === 0 && transform.y === 0}>Centre on canvas</button>

      <h3 className="editor-inspector-section-title">SIZE</h3>
      <div className="editor-clip-transform-row editor-clip-transform-pair">
        <ScrubNumberField label="Width" value={transform.width} min={1} max={300} onCommit={(width) => updateTransform({ width })} />
        <ScrubNumberField label="Height" value={transform.height} min={1} max={300} onCommit={(height) => updateTransform({ height })} />
      </div>

      <h3 className="editor-inspector-section-title">TRANSFORM</h3>
      <ScrubNumberField label="Scale" value={Math.round(transform.scale * 100)} min={10} max={500} unit="%" onCommit={(scale) => updateTransform({ scale: scale / 100 })} />
      <div className="editor-clip-transform-row editor-clip-transform-pair">
        <TransformField label="Rotation" value={transform.rotation} min={-360} max={360} unit="°" onChange={(rotation) => updateTransform({ rotation })} />
        <ScrubNumberField label="Opacity" value={Math.round(transform.opacity * 100)} min={0} max={100} unit="%" onCommit={(opacity) => updateTransform({ opacity: opacity / 100 })} />
      </div>
      <p className="editor-inspector-hint">Transform controls update the selected media on the canvas.</p>
    </section>
  );
}

function TransformField({ label, value, min, max, unit = "%", onChange }: { label: string; value: number; min: number; max: number; unit?: string; onChange: (value: number) => void }) {
  return <label className="editor-clip-field"><span>{label}</span><div className="editor-number-value"><Input type="number" min={min} max={max} value={value} onChange={(event) => onChange(Math.max(min, Math.min(max, Number(event.target.value || 0))))} /><span>{unit}</span></div></label>;
}

function OverlayMotionPanel({ overlay, fps, onChange }: { overlay: EditorOverlay; fps: number; onChange: (patch: Partial<EditorOverlay>) => void }) {
  const position = overlay.position ?? { x: overlay.placement === "top-left" ? 39 : 50, y: overlay.placement === "bottom" ? 86 : overlay.placement === "lower-third" ? 80 : overlay.placement === "below-center" ? 57 : overlay.placement === "top-left" ? 14 : 50 };
  return (
    <section className="editor-clip-inspector" aria-label="Selected layer motion">
      <h3 className="editor-inspector-section-title">POSITION</h3>
      <div className="editor-clip-transform-row editor-clip-transform-pair">
        <ScrubNumberField label="X" value={Math.round(position.x)} min={0} max={100} onCommit={(x) => onChange({ position: { ...position, x } })} />
        <ScrubNumberField label="Y" value={Math.round(position.y)} min={0} max={100} onCommit={(y) => onChange({ position: { ...position, y } })} />
      </div>
      <label className="editor-clip-field"><span>Placement</span><Select value={overlay.placement} onValueChange={(value) => {
        if (value === "center" || value === "below-center" || value === "bottom" || value === "top-left" || value === "lower-third") onChange({ placement: value, position: undefined });
      }}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="center">Center</SelectItem><SelectItem value="below-center">Below center</SelectItem><SelectItem value="bottom">Bottom</SelectItem><SelectItem value="top-left">Top left</SelectItem><SelectItem value="lower-third">Lower third</SelectItem></SelectContent></Select></label>
      <h3 className="editor-inspector-section-title">TIMING</h3>
      <ScrubNumberField label="Start (seconds)" value={editorFrameToSeconds(overlay.startFrame, fps)} min={0} max={3600} step={0.1} decimals={1} unit="s" onCommit={(start) => onChange({ startFrame: editorSecondsToFrame(start, fps) })} />
      <ScrubNumberField label="Duration (seconds)" value={editorFrameToSeconds(overlay.durationInFrames, fps)} min={0.1} max={3600} step={0.1} decimals={1} unit="s" onCommit={(duration) => onChange({ durationInFrames: Math.max(1, editorSecondsToFrame(duration, fps)) })} />
      <p className="editor-inspector-hint">Drag the selected layer directly on the canvas for precise placement.</p>
    </section>
  );
}
