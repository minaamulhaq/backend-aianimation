"use client";

import { TextPresetLibrary } from "@/components/editor/editor-preset-library";
import type { TextPreset } from "@/lib/editor/presets";

export function TextPanel({ onAdd }: { onAdd: (preset: TextPreset) => void }) {
  return <div className="editor-panel-content">
    <div className="editor-panel-heading"><div><h2>Text</h2><p>Add and style text layers</p></div></div>
    <TextPresetLibrary onAdd={onAdd} />
  </div>;
}
