import { AudioLines, Code2, Image as ImageIcon, Shapes, Type, Video, type LucideIcon } from "lucide-react";
import type { EditorAssetKind } from "@/lib/editor/document";

export type EditorPanelClipKind = EditorAssetKind | "text" | "caption" | "element" | "code";

export const CLIP_META: Record<EditorPanelClipKind, { label: string; icon: LucideIcon; color: string }> = {
  video: { label: "Video", icon: Video, color: "#f28b25" },
  image: { label: "Image", icon: ImageIcon, color: "#7c5ce3" },
  audio: { label: "Audio", icon: AudioLines, color: "#38b982" },
  text: { label: "Text", icon: Type, color: "#4bc4ad" },
  caption: { label: "Caption", icon: Type, color: "#4bc4ad" },
  element: { label: "Element", icon: Shapes, color: "#4bc4ad" },
  code: { label: "Code", icon: Code2, color: "#4bc4ad" },
};
