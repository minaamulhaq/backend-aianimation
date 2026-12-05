"use client";

import { Copy, Move, SlidersHorizontal, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { MotionPanel } from "@/components/editor/inspector/motion-panel";
import { StylePanel } from "@/components/editor/inspector/style-panel";
import { PanelTabs, type PanelTab } from "@/components/editor/panel-tabs";
import { CLIP_META, type EditorPanelClipKind } from "@/components/editor/clip-meta";
import type { EditorAsset, EditorClip, EditorOverlay } from "@/lib/editor/document";
import type { ElementPreset } from "@/lib/editor/presets";

type PreviewAsset = EditorAsset & { previewUrl: string };
type InspectorTab = "style" | "motion";
type MainTab = "media" | "text" | "elements" | "claude";

export function LeftPanel({
  selectedOverlay,
  selectedClip,
  selectedAsset,
  assets,
  fps,
  inspectorTab,
  onInspectorTabChange,
  activePanel,
  onActivePanelChange,
  browseTabs,
  onDuplicateClip,
  onDeleteClip,
  onUpdateClip,
  onReplaceAsset,
  onDuplicateOverlay,
  onDeleteOverlay,
  onUpdateOverlay,
  onOverlayStyleChange,
}: {
  selectedOverlay?: EditorOverlay;
  selectedClip?: EditorClip;
  selectedAsset?: PreviewAsset;
  assets: PreviewAsset[];
  fps: number;
  inspectorTab: InspectorTab;
  onInspectorTabChange: (tab: InspectorTab) => void;
  activePanel: MainTab;
  onActivePanelChange: (tab: MainTab) => void;
  browseTabs: PanelTab<MainTab>[];
  onDuplicateClip: () => void;
  onDeleteClip: () => void;
  onUpdateClip: (patch: Partial<EditorClip>) => void;
  onReplaceAsset: (assetId: string) => void;
  onDuplicateOverlay: () => void;
  onDeleteOverlay: () => void;
  onUpdateOverlay: (patch: Partial<EditorOverlay>) => void;
  onOverlayStyleChange: (preset: ElementPreset) => void;
}) {
  if (selectedOverlay) {
    const isCodeElement = Boolean(selectedOverlay.code || selectedOverlay.elementId.startsWith("custom:"));
    const kind: EditorPanelClipKind = isCodeElement ? "code" : selectedOverlay.kind === "text" ? "text" : selectedOverlay.kind === "caption" ? "caption" : "element";
    return <aside className="editor-left-panel">
      <ClipHeader name={selectedOverlay.name} kind={kind} onDuplicate={onDuplicateOverlay} onDelete={onDeleteOverlay} />
      <PanelTabs value={inspectorTab} onValueChange={onInspectorTabChange} tabs={[
        { value: "style", label: "Style", icon: SlidersHorizontal, content: <StylePanel overlay={selectedOverlay} assets={assets} fps={fps} onOverlayChange={onUpdateOverlay} onOverlayStyleChange={onOverlayStyleChange} /> },
        { value: "motion", label: "Motion", icon: Move, content: <MotionPanel overlay={selectedOverlay} fps={fps} onOverlayChange={onUpdateOverlay} /> },
      ]} />
    </aside>;
  }

  if (selectedClip && selectedAsset) {
    const kind = selectedAsset.contentType.startsWith("image/") ? "image" : selectedAsset.contentType.startsWith("audio/") ? "audio" : "video";
    return <aside className="editor-left-panel">
      <ClipHeader name={selectedClip.name || selectedAsset.name} kind={kind} onDuplicate={onDuplicateClip} onDelete={onDeleteClip} />
      <PanelTabs value={inspectorTab} onValueChange={onInspectorTabChange} tabs={[
        { value: "style", label: "Style", icon: SlidersHorizontal, content: <StylePanel clip={selectedClip} asset={selectedAsset} assets={assets} fps={fps} onUpdate={onUpdateClip} onReplaceAsset={onReplaceAsset} /> },
        { value: "motion", label: "Motion", icon: Move, content: <MotionPanel clip={selectedClip} asset={selectedAsset} fps={fps} onUpdate={onUpdateClip} /> },
      ]} />
    </aside>;
  }

  return <aside className="editor-left-panel">
    <PanelTabs value={activePanel} onValueChange={onActivePanelChange} tabs={browseTabs} rootClassName="editor-browse-tabs" listClassName="editor-panel-tabs" contentClassName="editor-browse-panel-content" />
  </aside>;
}

function ClipHeader({ name, kind, onDuplicate, onDelete }: { name: string; kind: EditorPanelClipKind; onDuplicate: () => void; onDelete: () => void }) {
  const meta = CLIP_META[kind];
  const Icon = meta.icon;
  return <div className="editor-selection-header">
    <div className={`editor-selection-icon is-${kind}`} style={{ background: meta.color }}><Icon size={17} /></div>
    <div className="editor-selection-title"><strong title={name}>{name}</strong><small>{meta.label}</small></div>
    <Button variant="ghost" size="icon" type="button" aria-label="Duplicate" title="Duplicate" onClick={onDuplicate}><Copy size={15} /></Button>
    <Button variant="ghost" size="icon" type="button" aria-label="Delete" title="Delete" onClick={onDelete}><Trash2 size={15} /></Button>
  </div>;
}
