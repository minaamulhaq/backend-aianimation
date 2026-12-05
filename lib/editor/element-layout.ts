export type EditorElementLayout = "full" | "title" | "caption" | "lower-third" | "square" | "callout";
export type ElementBox = { x: number; y: number; width: number; height: number };

/** Normalized layout boxes shared by the editor preview and Remotion frame renderer. */
export function editorElementBox(layout: EditorElementLayout | undefined, frameWidth: number, frameHeight: number): ElementBox {
  const presets: Record<EditorElementLayout, [number, number, number, number]> = {
    full: [0.5, 0.5, 1, 1],
    title: [0.5, 0.34, 0.84, 0.32],
    caption: [0.5, 0.25, 0.84, 0.2],
    "lower-third": [0.5, 0.8, 0.84, 0.28],
    square: [0.5, 0.5, 0.48, 0.48],
    callout: [0.5, 0.5, 0.56, 0.34],
  };
  const [centerX, centerY, widthRatio, heightRatio] = presets[layout ?? "full"];
  return { x: centerX * frameWidth, y: centerY * frameHeight, width: widthRatio * frameWidth, height: heightRatio * frameHeight };
}
