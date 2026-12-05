"use client";

import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useState } from "react";
import { editorFrameToSeconds, editorSecondsToFrame, type EditorOverlay } from "@/lib/editor/document";
import { ELEMENT_PRESETS, type ElementPreset } from "@/lib/editor/presets";
import type { EditorAsset } from "@/lib/editor/document";

export function EditorOverlayInspector({ overlay, fps, onChange, onStyleChange, assets }: {
  overlay: EditorOverlay; fps: number; onChange: (patch: Partial<EditorOverlay>) => void;
  onStyleChange: (preset: ElementPreset) => void;
  assets: Array<EditorAsset & { previewUrl: string }>;
}) {
  const [showFullCode, setShowFullCode] = useState(false);
  const [hyperframesSourceTab, setHyperframesSourceTab] = useState<"markup" | "css" | "animation">("markup");
  const captions = ELEMENT_PRESETS.filter((preset) => preset.kind === "caption");
  const hyperframesSource = overlay.hyperframes?.template === "custom-code" ? {
    markup: overlay.hyperframes.markup,
    css: overlay.hyperframes.css,
    animation: overlay.hyperframes.animation,
  } : null;
  const sourceText = hyperframesSource?.[hyperframesSourceTab] ?? "";
  const sourceLabel = hyperframesSourceTab === "markup" ? "HTML / SVG" : hyperframesSourceTab === "css" ? "CSS" : "GSAP";
  const sourceLines = sourceText.split("\n");
  return <section className="editor-overlay-inspector">
    {hyperframesSource && <div className="editor-code-source editor-hyperframes-source">
      <div className="editor-hyperframes-source-heading"><h3>HYPERFRAMES SOURCE</h3><span>MCP generated</span></div>
      <div className="editor-hyperframes-source-tabs" role="tablist" aria-label="Animation source code">
        {([ ["markup", "HTML / SVG"], ["css", "CSS"], ["animation", "GSAP"] ] as const).map(([tab, label]) => <button key={tab} id={`editor-hf-source-tab-${overlay.id}-${tab}`} type="button" role="tab" aria-controls={`editor-hf-source-panel-${overlay.id}`} aria-selected={hyperframesSourceTab === tab} onClick={() => { setHyperframesSourceTab(tab); setShowFullCode(false); }}>{label}</button>)}
      </div>
      <pre id={`editor-hf-source-panel-${overlay.id}`} role="tabpanel" aria-labelledby={`editor-hf-source-tab-${overlay.id}-${hyperframesSourceTab}`} aria-label={`${sourceLabel} source`}><code>{(showFullCode ? sourceText : sourceLines.slice(0, 4).join("\n")) || `/* No ${sourceLabel} source */`}</code></pre>
      {sourceLines.length > 4 && <button type="button" onClick={() => setShowFullCode((current) => !current)}>{showFullCode ? "Show less" : `Show all ${sourceLines.length} lines`}</button>}
      <p>Read only. Ask the connected MCP assistant to revise this animation; preview it on the canvas.</p>
    </div>}
    {overlay.code && <div className="editor-code-source"><h3>CODE</h3><pre>{(showFullCode ? overlay.code : overlay.code.split("\n").slice(0, 4).join("\n"))}</pre><button type="button" onClick={() => setShowFullCode((current) => !current)}>{showFullCode ? "Show less" : `Show all ${overlay.code.split("\n").length} lines`}</button><p>Read only. Change how it looks with the parameters below.</p></div>}
    {overlay.elementId.startsWith("custom:") && overlay.paramsSchema?.length ? <div className="editor-custom-code-params"><h3>Element parameters</h3>{overlay.paramsSchema.map((parameter) => {
      const value = overlay.params?.[parameter.key] ?? parameter.default;
      const update = (next: unknown) => onChange({ params: { ...overlay.params, [parameter.key]: next } });
      if (parameter.type === "boolean") return <label className="editor-control-field editor-custom-param-toggle" key={parameter.key}><span>{parameter.label}</span><input type="checkbox" checked={Boolean(value)} onChange={(event) => update(event.target.checked)} /></label>;
      if (parameter.type === "select") return <label className="editor-control-field" key={parameter.key}><span>{parameter.label}</span><Select value={String(value)} onValueChange={update}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{(parameter.options ?? []).map((option) => <SelectItem key={option} value={option}>{option}</SelectItem>)}</SelectContent></Select></label>;
      if (parameter.type === "font") return <label className="editor-control-field" key={parameter.key}><span>{parameter.label}</span><Select value={String(value)} onValueChange={update}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{["Inter", "Inter Tight", "Montserrat", "Poppins", "Bricolage Grotesque", "Space Grotesk", "Instrument Serif", "Playfair Display", "Playfair Display Italic"].map((font) => <SelectItem key={font} value={font}>{font}</SelectItem>)}</SelectContent></Select></label>;
      if (parameter.type === "image") return <label className="editor-control-field" key={parameter.key}><span>{parameter.label}</span><Select value={typeof value === "string" && value ? value : "__none__"} onValueChange={(next) => update(next === "__none__" ? "" : next)}><SelectTrigger><SelectValue placeholder="Choose project image" /></SelectTrigger><SelectContent><SelectItem value="__none__">None</SelectItem>{assets.filter((asset) => asset.contentType.startsWith("image/")).map((asset) => <SelectItem key={asset.id} value={asset.id}>{asset.name}</SelectItem>)}</SelectContent></Select></label>;
      return <label className="editor-control-field" key={parameter.key}><span>{parameter.label}</span><Input type={parameter.type === "number" ? "number" : parameter.type === "color" ? "color" : "text"} min={parameter.min} max={parameter.max} step={parameter.step ?? 1} value={String(value ?? "")} onChange={(event) => update(parameter.type === "number" ? Number(event.target.value) : event.target.value)} /></label>;
    })}</div> : null}
    {!overlay.code && !hyperframesSource && <>
    {overlay.kind === "caption" && <label className="editor-control-field"><span>Caption style</span><Select value={overlay.elementId} onValueChange={(value) => { const preset = captions.find((item) => item.elementId === value); if (preset) onStyleChange(preset); }}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{captions.map((preset) => <SelectItem key={preset.elementId} value={preset.elementId}>{preset.name}</SelectItem>)}</SelectContent></Select></label>}
    <label className="editor-control-field"><span>Text</span><textarea value={overlay.text} rows={3} onChange={(event) => onChange({ text: event.target.value })} /></label>
    {overlay.kind === "element" && overlay.subtitle !== "" && <label className="editor-control-field"><span>Supporting text</span><Input value={overlay.subtitle} onChange={(event) => onChange({ subtitle: event.target.value })} /></label>}
    <div className="editor-overlay-controls-grid">
      <label className="editor-control-field"><span>Font</span><Select value={overlay.fontFamily} onValueChange={(value) => { if (value) onChange({ fontFamily: value }); }}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{["Inter", "Inter Tight", "Montserrat", "Poppins", "Bricolage Grotesque", "Space Grotesk", "Instrument Serif", "Playfair Display", "Playfair Display Italic"].map((font) => <SelectItem key={font} value={font}>{font}</SelectItem>)}</SelectContent></Select></label>
      <label className="editor-control-field"><span>Weight</span><Select value={String(overlay.fontWeight)} onValueChange={(value) => { if (value) onChange({ fontWeight: Number(value) }); }}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{[400, 500, 600, 700, 800, 900].map((weight) => <SelectItem key={weight} value={String(weight)}>{weight}</SelectItem>)}</SelectContent></Select></label>
      <label className="editor-control-field"><span>Size</span><Input type="number" min={12} max={300} value={overlay.fontSize} onChange={(event) => onChange({ fontSize: Math.max(12, Number(event.target.value) || 12) })} /></label>
      <label className="editor-control-field"><span>Text colour</span><Input type="color" value={overlay.color} onChange={(event) => onChange({ color: event.target.value })} /></label>
      <label className="editor-control-field"><span>Accent</span><Input type="color" value={overlay.accentColor} onChange={(event) => onChange({ accentColor: event.target.value })} /></label>
      <label className="editor-control-field"><span>Background</span><Input type="color" value={/^#[0-9a-f]{6}$/i.test(overlay.backgroundColor) ? overlay.backgroundColor : "#111114"} onChange={(event) => onChange({ backgroundColor: event.target.value })} /></label>
      <label className="editor-control-field"><span>Alignment</span><Select value={overlay.align} onValueChange={(value) => { if (value === "left" || value === "center" || value === "right") onChange({ align: value }); }}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="left">Left</SelectItem><SelectItem value="center">Center</SelectItem><SelectItem value="right">Right</SelectItem></SelectContent></Select></label>
      <label className="editor-control-field"><span>Placement</span><Select value={overlay.placement} onValueChange={(value) => { if (value === "center" || value === "below-center" || value === "bottom" || value === "top-left" || value === "lower-third") onChange({ placement: value }); }}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="center">Center</SelectItem><SelectItem value="below-center">Below center</SelectItem><SelectItem value="bottom">Bottom</SelectItem><SelectItem value="top-left">Top left</SelectItem><SelectItem value="lower-third">Lower third</SelectItem></SelectContent></Select></label>
      <label className="editor-control-field"><span>Start (seconds)</span><Input type="number" min={0} step={0.1} value={editorFrameToSeconds(overlay.startFrame, fps).toFixed(1)} onChange={(event) => onChange({ startFrame: editorSecondsToFrame(Number(event.target.value) || 0, fps) })} /></label>
      <label className="editor-control-field"><span>Duration (seconds)</span><Input type="number" min={0.1} step={0.1} value={editorFrameToSeconds(overlay.durationInFrames, fps).toFixed(1)} onChange={(event) => onChange({ durationInFrames: Math.max(1, editorSecondsToFrame(Number(event.target.value) || 0.1, fps)) })} /></label>
    </div></>}
    <div className="editor-overlay-inspector-footer"><span>Drag on canvas to move · use Motion for precise placement</span></div>
  </section>;
}
