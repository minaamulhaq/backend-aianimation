"use client";

import { useMemo, useState } from "react";
import { Plus, Search, Shapes } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ELEMENT_CATEGORIES, ELEMENT_PRESETS, TEXT_PRESETS, type ElementPreset, type TextPreset } from "@/lib/editor/presets";

export function TextPresetLibrary({ onAdd }: { onAdd: (preset: TextPreset) => void }) {
  return <div className="editor-preset-library">
    <p className="editor-preset-hint">Click to add at the playhead. Adjust the text and style after adding.</p>
    <div className="editor-text-preset-list">{TEXT_PRESETS.map((preset) => <button key={preset.elementId} type="button" className="editor-text-preset" onClick={() => onAdd(preset)}>
      <span style={{ fontFamily: preset.fontFamily, fontWeight: preset.fontWeight, color: preset.color === "#ffffff" ? undefined : preset.color, fontSize: `${Math.max(12, preset.fontSize / 5)}px` }}>{preset.text}</span>
      <small>{preset.name.toUpperCase()}</small><Plus size={15} />
    </button>)}</div>
    <div className="editor-caption-intro"><strong>Caption looks</strong><span>Choose a caption preset in Elements, then edit its text and style.</span></div>
  </div>;
}

function ElementSample({ preset }: { preset: ElementPreset }) {
  const isFull = preset.category === "Backgrounds" || preset.category === "Transitions";
  const background = preset.elementId === "gradient-mesh" ? `radial-gradient(circle at 28% 42%,${preset.accentColor},transparent 52%),linear-gradient(135deg,${preset.backgroundColor},#111)` :
    preset.elementId === "dot-grid" ? `radial-gradient(${preset.accentColor} 1px,transparent 1px),${preset.backgroundColor}` :
      preset.elementId === "noise-waves" ? `repeating-radial-gradient(ellipse at 50% 120%,transparent 0 8px,${preset.accentColor}88 9px 10px,transparent 11px 18px),${preset.backgroundColor}` :
        preset.category === "Backgrounds" ? preset.backgroundColor :
          preset.elementId.includes("caption") ? preset.elementId === "lead-in-caption" ? `linear-gradient(transparent 45%,${preset.accentColor} 45% 75%,transparent 75%)` : "#101014" :
            isFull ? preset.backgroundColor : "#111114";
  return <span className={`editor-element-sample ${isFull ? "is-full" : ""}`} style={{ background, backgroundSize: preset.elementId === "dot-grid" ? "12px 12px,auto" : undefined }}>
    {preset.text ? <span style={{ color: preset.elementId === "stat-card" ? preset.accentColor : preset.color, fontFamily: preset.fontFamily, fontWeight: preset.fontWeight, textAlign: preset.align, fontSize: preset.fontSize > 90 ? 16 : preset.fontSize > 65 ? 13 : 11, lineHeight: 1.05 }}>{preset.text.split(/(\*[^*]+\*)/g).map((part, index) => part.startsWith("*") && part.endsWith("*") ? <em key={index} style={{ color: preset.accentColor }}>{part.slice(1, -1)}</em> : <span key={index}>{part}</span>)}</span> : <Shapes size={25} style={{ color: preset.accentColor }} />}
    {preset.subtitle && <small>{preset.subtitle}</small>}
  </span>;
}

export function ElementPresetLibrary({ onAdd }: { onAdd: (preset: ElementPreset) => void }) {
  const [filter, setFilter] = useState("All");
  const [search, setSearch] = useState("");
  const filtered = useMemo(() => ELEMENT_PRESETS.filter((preset) =>
    (filter === "All" || preset.category === filter) &&
    (!search.trim() || `${preset.name} ${preset.category} ${preset.subtitle}`.toLowerCase().includes(search.trim().toLowerCase()))
  ), [filter, search]);
  return <div className="editor-preset-library">
    <label className="editor-element-search"><Search size={15} /><Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search elements" aria-label="Search elements" /></label>
    <div className="editor-element-categories" aria-label="Element categories">
      {["All", ...ELEMENT_CATEGORIES, "Mine"].map((category) => <Button type="button" key={category} variant={filter === category ? "default" : "secondary"} size="sm" onClick={() => setFilter(category)}>{category}</Button>)}
    </div>
    {filter === "Mine" ? <div className="editor-empty-panel"><Shapes size={23} /><strong>Nothing saved yet</strong><span>Your saved elements will appear here.</span></div> : filtered.length ? <div className="editor-element-grid">{filtered.map((preset) => <button key={preset.elementId} type="button" className="editor-element-card" title={`${preset.name}: click to add at the playhead`} onClick={() => onAdd(preset)}>
      <ElementSample preset={preset} /><strong>{preset.name}</strong><small>{preset.category}</small>
    </button>)}</div> : <div className="editor-empty-panel"><Search size={23} /><strong>No matches</strong><span>Try a different search.</span></div>}
  </div>;
}
