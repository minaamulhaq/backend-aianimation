import type { EditorCaption } from "@/lib/editor/document";
import type { EditorOverlay } from "@/lib/editor/document";

export type TextPreset = Pick<EditorOverlay, "elementId" | "name" | "text" | "fontFamily" | "fontSize" | "fontWeight" | "color" | "accentColor" | "backgroundColor" | "align" | "placement"> & { seconds: number };
export type ElementPreset = TextPreset & { category: string; kind: "caption" | "element"; subtitle: string };

export const TEXT_PRESETS: TextPreset[] = [
  { elementId: "title", name: "Title", text: "Make it move", fontFamily: "Bricolage Grotesque", fontSize: 118, fontWeight: 800, color: "#ffffff", accentColor: "#ff5a1f", backgroundColor: "transparent", align: "center", placement: "center", seconds: 3 },
  { elementId: "subtitle", name: "Subtitle", text: "A short line that sets the scene", fontFamily: "Inter", fontSize: 54, fontWeight: 600, color: "#ffffff", accentColor: "#ff5a1f", backgroundColor: "transparent", align: "center", placement: "below-center", seconds: 3 },
  { elementId: "body", name: "Body", text: "Body text for explaining an idea", fontFamily: "Inter", fontSize: 44, fontWeight: 400, color: "#ffffff", accentColor: "#ff5a1f", backgroundColor: "transparent", align: "left", placement: "center", seconds: 4 },
  { elementId: "caption", name: "Caption", text: "This is what a caption looks like", fontFamily: "Inter", fontSize: 44, fontWeight: 600, color: "#ffffff", accentColor: "#ff5a1f", backgroundColor: "#111114", align: "center", placement: "bottom", seconds: 3 },
  { elementId: "label", name: "Label", text: "NEW FEATURE", fontFamily: "Space Grotesk", fontSize: 34, fontWeight: 700, color: "#f2622e", accentColor: "#f2622e", backgroundColor: "transparent", align: "left", placement: "top-left", seconds: 3 },
  { elementId: "quote", name: "Quote", text: "Simple things, done well.", fontFamily: "Instrument Serif", fontSize: 82, fontWeight: 400, color: "#ffffff", accentColor: "#ccff00", backgroundColor: "#111114", align: "center", placement: "center", seconds: 4 },
];

export const ELEMENT_CATEGORIES = ["Titles", "Lower thirds", "Logos", "Backgrounds", "Transitions", "Callouts"] as const;

export const ELEMENT_PRESETS: ElementPreset[] = [
  { elementId: "crisp-caption", name: "Modern · Crisp", category: "Titles", kind: "caption", text: "this was *beautiful*", subtitle: "Montserrat · warm accent", fontFamily: "Montserrat", fontSize: 62, fontWeight: 700, color: "#ffffff", accentColor: "#ead9b0", backgroundColor: "transparent", align: "center", placement: "bottom", seconds: 3 },
  { elementId: "lead-in-caption", name: "Modern · Lead-in", category: "Titles", kind: "caption", text: "then this *video*", subtitle: "Lead-in · highlighted word", fontFamily: "Inter Tight", fontSize: 76, fontWeight: 800, color: "#ffffff", accentColor: "#e11d2e", backgroundColor: "#e11d2e", align: "center", placement: "center", seconds: 3 },
  { elementId: "accent-caption", name: "Modern · Accent colour", category: "Titles", kind: "caption", text: "this one is *different*", subtitle: "Poppins · accent underline", fontFamily: "Poppins", fontSize: 66, fontWeight: 600, color: "#ffffff", accentColor: "#8b5cf6", backgroundColor: "transparent", align: "center", placement: "bottom", seconds: 3 },
  { elementId: "heavy-caption", name: "Modern · Heavy fill", category: "Titles", kind: "caption", text: "stop *scrolling*", subtitle: "Inter Tight · heavy fill", fontFamily: "Inter Tight", fontSize: 108, fontWeight: 900, color: "#f2c9cf", accentColor: "#e11d2e", backgroundColor: "transparent", align: "center", placement: "center", seconds: 3 },
  { elementId: "kinetic-caption", name: "Kinetic Caption", category: "Titles", kind: "caption", text: "make it *move*", subtitle: "Word-timed animated caption", fontFamily: "Inter", fontSize: 82, fontWeight: 900, color: "#ffffff", accentColor: "#ff3b30", backgroundColor: "transparent", align: "center", placement: "bottom", seconds: 3 },
  { elementId: "big-title", name: "Big Title", category: "Titles", kind: "element", text: "Big idea", subtitle: "Animated title", fontFamily: "Bricolage Grotesque", fontSize: 130, fontWeight: 800, color: "#ffffff", accentColor: "#f2622e", backgroundColor: "transparent", align: "center", placement: "center", seconds: 3 },
  { elementId: "kinetic-words", name: "Kinetic Words", category: "Titles", kind: "element", text: "say it with motion", subtitle: "Word-by-word title", fontFamily: "Inter Tight", fontSize: 82, fontWeight: 800, color: "#ffffff", accentColor: "#ff5a1f", backgroundColor: "transparent", align: "center", placement: "center", seconds: 3 },
  { elementId: "typewriter", name: "Typewriter", category: "Titles", kind: "element", text: "A new idea...", subtitle: "Type-on title", fontFamily: "Space Grotesk", fontSize: 72, fontWeight: 600, color: "#ffffff", accentColor: "#ccff00", backgroundColor: "transparent", align: "center", placement: "center", seconds: 3 },
  { elementId: "bar-lower-third", name: "Bar Lower Third", category: "Lower thirds", kind: "element", text: "Your Name", subtitle: "Role or description", fontFamily: "Inter", fontSize: 48, fontWeight: 700, color: "#ffffff", accentColor: "#ff5a1f", backgroundColor: "#191919", align: "left", placement: "lower-third", seconds: 4 },
  { elementId: "pill-name-tag", name: "Pill Name Tag", category: "Lower thirds", kind: "element", text: "Creator Name", subtitle: "@yourhandle", fontFamily: "Inter", fontSize: 44, fontWeight: 700, color: "#ffffff", accentColor: "#ff5a1f", backgroundColor: "#292929", align: "left", placement: "lower-third", seconds: 4 },
  { elementId: "svg-logo-reveal", name: "SVG Logo Reveal", category: "Logos", kind: "element", text: "A", subtitle: "Animated logo reveal", fontFamily: "Inter", fontSize: 150, fontWeight: 800, color: "#ffffff", accentColor: "#ff5a1f", backgroundColor: "#ff5a1f", align: "center", placement: "center", seconds: 3 },
  { elementId: "logo-spin", name: "Logo Spin", category: "Logos", kind: "element", text: "M", subtitle: "Spinning logo mark", fontFamily: "Inter", fontSize: 150, fontWeight: 800, color: "#ffffff", accentColor: "#ff5a1f", backgroundColor: "#ff5a1f", align: "center", placement: "center", seconds: 3 },
  { elementId: "gradient-mesh", name: "Gradient Mesh", category: "Backgrounds", kind: "element", text: "", subtitle: "Soft multi-colour backdrop", fontFamily: "Inter", fontSize: 72, fontWeight: 700, color: "#ffffff", accentColor: "#8b5cf6", backgroundColor: "#31145f", align: "center", placement: "center", seconds: 4 },
  { elementId: "dot-grid", name: "Dot Grid", category: "Backgrounds", kind: "element", text: "", subtitle: "Animated dot pattern", fontFamily: "Inter", fontSize: 72, fontWeight: 700, color: "#ffffff", accentColor: "#8b5cf6", backgroundColor: "#191421", align: "center", placement: "center", seconds: 4 },
  { elementId: "noise-waves", name: "Noise Waves", category: "Backgrounds", kind: "element", text: "", subtitle: "Layered flowing waves", fontFamily: "Inter", fontSize: 72, fontWeight: 700, color: "#ffffff", accentColor: "#9c6bff", backgroundColor: "#161020", align: "center", placement: "center", seconds: 4 },
  { elementId: "solid-colour", name: "Solid Colour", category: "Backgrounds", kind: "element", text: "", subtitle: "Full-frame colour", fontFamily: "Inter", fontSize: 72, fontWeight: 700, color: "#ffffff", accentColor: "#ff5a1f", backgroundColor: "#34205a", align: "center", placement: "center", seconds: 4 },
  { elementId: "shutter-open", name: "Shutter Open", category: "Transitions", kind: "element", text: "", subtitle: "Top-and-bottom shutter", fontFamily: "Inter", fontSize: 72, fontWeight: 700, color: "#ffffff", accentColor: "#ccff00", backgroundColor: "#101010", align: "center", placement: "center", seconds: 1 },
  { elementId: "shutter-cut", name: "Shutter Cut", category: "Transitions", kind: "element", text: "", subtitle: "Fast cut with a flash", fontFamily: "Inter", fontSize: 72, fontWeight: 700, color: "#ffffff", accentColor: "#ccff00", backgroundColor: "#101010", align: "center", placement: "center", seconds: 1 },
  { elementId: "wipe", name: "Wipe", category: "Transitions", kind: "element", text: "", subtitle: "Angled colour wipe", fontFamily: "Inter", fontSize: 72, fontWeight: 700, color: "#ffffff", accentColor: "#ff5a1f", backgroundColor: "#ff5a1f", align: "center", placement: "center", seconds: 1 },
  { elementId: "shape-grow", name: "Shape Grow", category: "Transitions", kind: "element", text: "", subtitle: "Growing shape transition", fontFamily: "Inter", fontSize: 72, fontWeight: 700, color: "#ffffff", accentColor: "#8b5cf6", backgroundColor: "#8b5cf6", align: "center", placement: "center", seconds: 1 },
  { elementId: "circle-reveal", name: "Circle Reveal", category: "Transitions", kind: "element", text: "", subtitle: "Circular reveal transition", fontFamily: "Inter", fontSize: 72, fontWeight: 700, color: "#ffffff", accentColor: "#8b5cf6", backgroundColor: "#0b0b12", align: "center", placement: "center", seconds: 1 },
  { elementId: "arrow-pointer", name: "Arrow Pointer", category: "Callouts", kind: "element", text: "Look here", subtitle: "Point to a detail", fontFamily: "Inter", fontSize: 54, fontWeight: 700, color: "#ffffff", accentColor: "#ff5a1f", backgroundColor: "transparent", align: "left", placement: "center", seconds: 3 },
  { elementId: "highlight-box", name: "Highlight Box", category: "Callouts", kind: "element", text: "Key point", subtitle: "Frame an important detail", fontFamily: "Inter", fontSize: 54, fontWeight: 700, color: "#ffffff", accentColor: "#ccff00", backgroundColor: "transparent", align: "center", placement: "center", seconds: 3 },
  { elementId: "badge-pop", name: "Badge Pop", category: "Callouts", kind: "element", text: "NEW", subtitle: "Pop-in badge", fontFamily: "Inter", fontSize: 54, fontWeight: 800, color: "#ffffff", accentColor: "#ff5a1f", backgroundColor: "#ff5a1f", align: "center", placement: "top-left", seconds: 3 },
  { elementId: "dark-list-card", name: "Dark List Card", category: "Callouts", kind: "element", text: "three things", subtitle: "write, ship, repeat", fontFamily: "Montserrat", fontSize: 54, fontWeight: 800, color: "#ffffff", accentColor: "#ead9b0", backgroundColor: "#0d0d0d", align: "left", placement: "center", seconds: 4 },
  { elementId: "checklist-card", name: "Checklist Card", category: "Callouts", kind: "element", text: "Blueprint", subtitle: "Content, Distribution, Sales", fontFamily: "Inter", fontSize: 54, fontWeight: 800, color: "#1b1333", accentColor: "#7c3aed", backgroundColor: "#ffffff", align: "left", placement: "center", seconds: 4 },
  { elementId: "stat-card", name: "Stat Card", category: "Callouts", kind: "element", text: "10K", subtitle: "followers · in 90 days", fontFamily: "Inter", fontSize: 100, fontWeight: 900, color: "#1b1333", accentColor: "#ff3b30", backgroundColor: "#ffffff", align: "center", placement: "center", seconds: 4 },
  { elementId: "quote-card", name: "Quote Card", category: "Callouts", kind: "element", text: "You don't need more ideas. You need distribution.", subtitle: "", fontFamily: "Playfair Display", fontSize: 66, fontWeight: 700, color: "#1b1333", accentColor: "#ff3b30", backgroundColor: "#ffffff", align: "left", placement: "center", seconds: 4 },
];

export function captionCues(text: string, durationInFrames: number, fps: number): EditorCaption[] {
  const words = text.replace(/[\*~_]/g, "").split(/\s+/).filter(Boolean);
  const totalMs = Math.max(1, Math.round((durationInFrames / fps) * 1000));
  return words.map((word, index) => {
    const startMs = Math.round((index / Math.max(1, words.length)) * totalMs);
    const endMs = Math.round(((index + 1) / Math.max(1, words.length)) * totalMs);
    return { text: `${index ? " " : ""}${word}`, startMs, endMs, timestampMs: Math.round((startMs + endMs) / 2), confidence: null };
  });
}

export function createOverlay(preset: TextPreset | ElementPreset, kind: EditorOverlay["kind"], startFrame: number, fps: number): EditorOverlay {
  const text = preset.text;
  const durationInFrames = Math.max(1, Math.round(preset.seconds * fps));
  const captions = kind === "caption" ? captionCues(text, durationInFrames, fps) : [];
  return {
    id: crypto.randomUUID(), elementId: preset.elementId, kind,
    engine: "remotion",
    category: "category" in preset ? preset.category : "Titles",
    name: preset.name, text, subtitle: "subtitle" in preset ? preset.subtitle : "",
    startFrame: Math.max(0, startFrame), durationInFrames,
    fontFamily: preset.fontFamily, fontSize: preset.fontSize, fontWeight: preset.fontWeight,
    color: preset.color, accentColor: preset.accentColor, backgroundColor: preset.backgroundColor,
    align: preset.align, placement: preset.placement, captions,
  };
}
