"use client";

import type { ChangeEvent, RefObject } from "react";
import { Button } from "@/components/ui/button";
import { ElementPresetLibrary } from "@/components/editor/editor-preset-library";
import type { ElementPreset } from "@/lib/editor/presets";

export function ElementsPanel({ error, captionInput, onCaptionImport, onAdd }: { error: string; captionInput: RefObject<HTMLInputElement | null>; onCaptionImport: (event: ChangeEvent<HTMLInputElement>) => void; onAdd: (preset: ElementPreset) => void }) {
  return <div className="editor-panel-content">
    <div className="editor-panel-heading"><div><h2>Elements</h2><p>Captions, graphics and animation layers</p></div><Button type="button" variant="outline" size="sm" onClick={() => captionInput.current?.click()}>Import SRT/VTT</Button></div>
    <input ref={captionInput} type="file" accept=".srt,.vtt,text/vtt,application/x-subrip" hidden onChange={onCaptionImport} />
    {error && <div role="alert" className="editor-inline-error">{error}</div>}
    <ElementPresetLibrary onAdd={onAdd} />
  </div>;
}
