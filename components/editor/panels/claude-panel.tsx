"use client";

import { ClaudeMcpPanel } from "@/components/editor/claude-mcp-panel";
import type { EditorDocument } from "@/lib/editor/document";

export function ClaudePanel({ projectId, selectedClipId, selectedOverlayId, active, onKeyAvailabilityChange, onPendingDraftDocumentChange }: {
  projectId: string;
  selectedClipId: string;
  selectedOverlayId: string;
  active: boolean;
  onKeyAvailabilityChange: (available: boolean) => void;
  onPendingDraftDocumentChange: (document: EditorDocument | null) => void;
}) {
  return <div className="editor-panel-content editor-claude-panel">
    <ClaudeMcpPanel projectId={projectId} selectedClipId={selectedClipId} selectedOverlayId={selectedOverlayId} active={active} onKeyAvailabilityChange={onKeyAvailabilityChange} onPendingDraftDocumentChange={onPendingDraftDocumentChange} />
  </div>;
}
