import type { CSSProperties } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { editorFontSizeScale, type EditorOverlay } from "@/lib/editor/document";
import type { EditorOverlayPosition } from "@/lib/editor/document";
import { compileCode } from "@/lib/code-clips/compile";
import { createEditorCodeHelpers, preloadCodeImages } from "@/lib/code-clips/assets";
import type { EditorAsset } from "@/lib/editor/document";
import { editorElementBox } from "@/lib/editor/element-layout";

const EMPTY_CODE_PARAMS: Record<string, unknown> = Object.freeze({});
const EMPTY_CODE_PARAMS_SCHEMA: NonNullable<EditorOverlay["paramsSchema"]> = Object.freeze([]) as unknown as NonNullable<EditorOverlay["paramsSchema"]>;
const EMPTY_CODE_FONTS: string[] = Object.freeze([]) as unknown as string[];

function defaultPosition(overlay: EditorOverlay): EditorOverlayPosition {
  if (overlay.layout === "caption") return { x: 50, y: 25 };
  if (overlay.layout === "title") return { x: 50, y: 34 };
  if (overlay.layout === "lower-third") return { x: 50, y: 80 };
  if (overlay.layout === "full") return { x: 50, y: 50 };
  if (overlay.placement === "top-left") return { x: 39, y: 14 };
  if (overlay.placement === "below-center") return { x: 50, y: 57 };
  if (overlay.placement === "lower-third") return { x: 50, y: 80 };
  if (overlay.placement === "bottom") return { x: 50, y: 86 };
  return { x: 50, y: 50 };
}

function captionTokens(text: string) {
  let nextWordIndex = 0;
  return text.split(/(\*[^*]+\*|~[^~]+~|_[^_]+_)/g).flatMap((part) => {
    const marked = part.length > 2 && /^[*~_]$/.test(part[0]) && part.at(-1) === part[0];
    const content = marked ? part.slice(1, -1) : part;
    return content.split(/(\s+)/).filter(Boolean).map((word) => {
      const wordIndex = word.trim() ? nextWordIndex++ : -1;
      return { word, marked, italic: marked && part.startsWith("_"), wordIndex };
    });
  });
}

function CaptionWords({ text, accentColor, id, activeWord }: { text: string; accentColor: string; id: string; activeWord: number }) {
  return <>{captionTokens(text).map((token, index) => <span key={`${id}-${index}`} style={{ color: token.marked || token.wordIndex === activeWord ? accentColor : undefined, fontStyle: token.italic ? "italic" : undefined }}>{token.word}</span>)}</>;
}

export function EditorOverlayPreview({ overlay, assets, currentFrame, fps, selected, frameSize = { width: 1920, height: 1080 }, onSelect, onMove, hyperframesFallback = false, stackingOrder = 0, interactionOnly = false }: {
  overlay: EditorOverlay;
  assets: Array<EditorAsset & { previewUrl: string }>;
  currentFrame: number;
  fps: number;
  selected: boolean;
  frameSize?: { width: number; height: number };
  onSelect: (id: string) => void;
  onMove: (id: string, position: EditorOverlayPosition) => void;
  hyperframesFallback?: boolean;
  stackingOrder?: number;
  interactionOnly?: boolean;
}) {
  const drag = useRef<{ pointerX: number; pointerY: number; canvas: DOMRect; start: EditorOverlayPosition; position: EditorOverlayPosition; moved: boolean } | null>(null);
  const [previewPosition, setPreviewPosition] = useState<EditorOverlayPosition | null>(null);
  const active = currentFrame >= overlay.startFrame && currentFrame < overlay.startFrame + overlay.durationInFrames;
  if (!active) return null;
  const elapsedMs = ((currentFrame - overlay.startFrame) / fps) * 1000;
  const activeWord = overlay.captions.findIndex((caption) => elapsedMs >= caption.startMs && elapsedMs < caption.endMs);
  const lower = overlay.placement === "bottom" || overlay.placement === "lower-third";
  const fullBleed = overlay.category === "Backgrounds" || overlay.category === "Transitions";
  const position = previewPosition ?? overlay.position;
  const top = fullBleed ? 0 : overlay.placement === "top-left" ? "9%" : overlay.placement === "below-center" ? "57%" : lower ? "auto" : "50%";
  const bottom = fullBleed ? 0 : lower ? (overlay.placement === "lower-third" ? "11%" : "12%") : "auto";
  const left = fullBleed ? 0 : overlay.placement === "top-left" ? "7%" : "8%";
  const card = ["checklist-card", "stat-card", "quote-card", "dark-list-card"].includes(overlay.elementId);
  const backgroundImage = overlay.elementId === "gradient-mesh" ? `radial-gradient(circle at 25% 35%, ${overlay.accentColor}, transparent 55%), linear-gradient(135deg, ${overlay.backgroundColor}, #111114)` :
    overlay.elementId === "dot-grid" ? `radial-gradient(${overlay.accentColor} 1px, transparent 1px)` :
      overlay.elementId === "noise-waves" ? `repeating-radial-gradient(ellipse at 50% 120%, transparent 0 12px, ${overlay.accentColor}55 13px 15px, transparent 16px 26px)` :
        overlay.elementId === "bar-lower-third" ? `linear-gradient(90deg, ${overlay.backgroundColor}f2, ${overlay.backgroundColor}b8)` : "none";
  const backgroundColor = overlay.elementId === "gradient-mesh" || overlay.elementId === "solid-colour" || overlay.elementId === "dot-grid" || overlay.elementId === "noise-waves" || overlay.elementId === "pill-name-tag" || overlay.elementId === "lead-in-caption" || card
    ? overlay.backgroundColor
    : "transparent";
  const style: CSSProperties = {
    position: "absolute", zIndex: 2 + stackingOrder,
    top: fullBleed ? 0 : position ? `${position.y}%` : top,
    bottom: fullBleed ? 0 : position ? "auto" : bottom,
    left: fullBleed ? 0 : position ? `${position.x}%` : left,
    width: fullBleed ? "100%" : overlay.placement === "top-left" ? "64%" : "84%",
    height: fullBleed ? "100%" : undefined, minHeight: fullBleed ? "100%" : undefined,
    transform: fullBleed ? undefined : position ? "translate(-50%, -50%)" : overlay.placement === "center" || overlay.placement === "below-center" ? "translateY(-50%)" : undefined,
    display: "flex", flexDirection: "column", justifyContent: "center", alignItems: fullBleed ? "stretch" : overlay.align === "left" ? "flex-start" : overlay.align === "right" ? "flex-end" : "center",
    padding: card ? "7%" : overlay.elementId === "pill-name-tag" ? "1.2em 1.7em" : overlay.kind === "caption" ? "0.16em 0.35em" : "0.15em 0.25em",
    borderRadius: card ? "0.08em" : overlay.elementId === "pill-name-tag" || overlay.kind === "caption" && overlay.elementId === "lead-in-caption" ? "999px" : overlay.elementId === "badge-pop" ? "0.4em" : "0.08em",
    color: overlay.color, backgroundColor, backgroundImage,
    backgroundSize: overlay.elementId === "dot-grid" ? "18px 18px" : undefined,
    textAlign: overlay.align, fontFamily: overlay.fontFamily, fontSize: `${Math.max(0.045, editorFontSizeScale(overlay.fontSize) * 100)}cqw`,
    fontWeight: overlay.fontWeight, lineHeight: 1.08, textShadow: card ? "none" : "0 3px 12px #0009",
    boxShadow: card ? "0 18px 48px #0005" : overlay.elementId === "highlight-box" ? `inset 0 0 0 4px ${overlay.accentColor}` : undefined,
    outline: selected ? "2px solid #397bfa" : "none", outlineOffset: "3px", cursor: fullBleed ? "default" : selected ? "move" : "pointer", pointerEvents: fullBleed ? "none" : "auto",
    opacity: overlay.elementId === "shutter-open" || overlay.elementId === "shutter-cut" || overlay.elementId === "wipe" || overlay.elementId === "circle-reveal" || overlay.elementId === "shape-grow" ? 0.65 : 1,
    clipPath: overlay.elementId === "circle-reveal" ? "circle(42% at 50% 50%)" : overlay.elementId === "wipe" ? "polygon(0 100%, 0 75%, 100% 0, 100% 100%)" : undefined,
  };
  if (overlay.code) {
    const box = editorElementBox(overlay.layout, frameSize.width, frameSize.height);
    const center = position ?? { x: box.x / frameSize.width * 100, y: box.y / frameSize.height * 100 };
    Object.assign(style, { top: `${center.y}%`, bottom: "auto", left: `${center.x}%`, width: `${box.width / frameSize.width * 100}%`, height: `${box.height / frameSize.height * 100}%`, minHeight: 0, transform: "translate(-50%, -50%)", padding: 0, backgroundColor: "transparent", backgroundImage: "none", textShadow: "none", overflow: "hidden" });
  }
  if (overlay.hyperframes) Object.assign(style, { width: "84%", height: hyperframesFallback ? undefined : "26%", minHeight: hyperframesFallback ? 0 : "10%", padding: 0, border: 0, borderRadius: 0, color: hyperframesFallback ? overlay.color : "transparent", backgroundColor: "transparent", backgroundImage: "none", boxShadow: "none", textShadow: hyperframesFallback ? "0 3px 12px #0009" : "none" });
  if (overlay.hyperframes?.template === "custom-code") Object.assign(style, { width: `${overlay.hyperframes.widthPercent}%`, height: `${overlay.hyperframes.heightPercent}%`, minHeight: 0, padding: 0, border: 0, borderRadius: 0, overflow: "hidden" });
  if (interactionOnly) Object.assign(style, { color: "transparent", backgroundColor: "transparent", backgroundImage: "none", backgroundSize: undefined, boxShadow: "none", textShadow: "none", clipPath: "none" });
  const displayText = overlay.text.replace(/\*/g, "").replace(/~/g, "").replace(/_/g, "");
  return <button type="button" aria-label={`${selected ? "Move" : "Select"} ${overlay.name}`} aria-pressed={selected} className={`editor-overlay-preview ${overlay.hyperframes ? "is-hyperframes-motion" : ""} ${selected ? "is-selected" : ""} element-${overlay.elementId} ${overlay.kind === "caption" ? `is-caption style-${overlay.elementId}` : `is-${overlay.category.toLowerCase().replaceAll(" ", "-")}`}`} style={style} onPointerDown={(event) => {
    if (event.button !== 0 || fullBleed) return;
    event.preventDefault();
    event.stopPropagation();
    onSelect(overlay.id);
    const canvas = event.currentTarget.parentElement?.getBoundingClientRect();
    if (!canvas) return;
    const start = overlay.position ?? defaultPosition(overlay);
    drag.current = { pointerX: event.clientX, pointerY: event.clientY, canvas, start, position: start, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  }} onPointerMove={(event) => {
    const current = drag.current;
    if (!current || event.buttons !== 1) return;
    const dx = event.clientX - current.pointerX;
    const dy = event.clientY - current.pointerY;
    current.moved ||= Math.abs(dx) > 2 || Math.abs(dy) > 2;
    current.position = {
      x: Math.max(1, Math.min(99, current.start.x + dx / current.canvas.width * 100)),
      y: Math.max(1, Math.min(99, current.start.y + dy / current.canvas.height * 100)),
    };
    setPreviewPosition(current.position);
  }} onPointerUp={() => {
    const current = drag.current;
    drag.current = null;
    setPreviewPosition(null);
    if (current?.moved) onMove(overlay.id, current.position);
  }} onPointerCancel={() => { drag.current = null; setPreviewPosition(null); }} onClick={(event) => { event.stopPropagation(); onSelect(overlay.id); }}>
    {interactionOnly ? null : overlay.hyperframes && hyperframesFallback ? <><span className="editor-overlay-copy">{displayText}</span><small>HyperFrames title · static review frame</small></> : !overlay.hyperframes && <>
      {overlay.code ? <CodeElementCanvas code={overlay.code} params={overlay.params ?? EMPTY_CODE_PARAMS} paramsSchema={overlay.paramsSchema ?? EMPTY_CODE_PARAMS_SCHEMA} fonts={overlay.fonts ?? EMPTY_CODE_FONTS} assets={assets} time={(currentFrame - overlay.startFrame) / fps} duration={overlay.durationInFrames / fps} width={editorElementBox(overlay.layout, frameSize.width, frameSize.height).width} height={editorElementBox(overlay.layout, frameSize.width, frameSize.height).height} /> : null}
      {!overlay.code && overlay.elementId === "arrow-pointer" && <span className="editor-overlay-arrow" style={{ color: overlay.accentColor }}>↘</span>}
      {overlay.elementId === "badge-pop" && <span className="editor-overlay-badge-mark" style={{ background: overlay.accentColor }}>✦</span>}
      {overlay.elementId === "logo-spin" || overlay.elementId === "svg-logo-reveal" ? <span className="editor-overlay-logo" style={{ background: overlay.backgroundColor, color: overlay.color }}>{displayText.slice(0, 2)}</span> : null}
      {overlay.elementId === "stat-card" ? <strong style={{ color: overlay.accentColor }}>{displayText}</strong> : <span className="editor-overlay-copy"><CaptionWords text={overlay.text} accentColor={overlay.accentColor} id={overlay.id} activeWord={activeWord} /></span>}
      {overlay.subtitle && <small>{overlay.subtitle}</small>}
      {overlay.elementId === "checklist-card" && <small className="editor-overlay-list">✓ {overlay.subtitle.split(",").join("　 ✓ ")}</small>}
    </>}
  </button>;
}

function CodeElementCanvas({ code, params, paramsSchema, fonts, assets, time, duration, width, height }: { code: string; params: Record<string, unknown>; paramsSchema: NonNullable<EditorOverlay["paramsSchema"]>; fonts: string[]; assets: Array<EditorAsset & { previewUrl: string }>; time: number; duration: number; width: number; height: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const lastError = useRef<string | null>(null);
  const [readyImageKey, setReadyImageKey] = useState("");
  const [renderError, setRenderError] = useState("");
  const compiled = useMemo(() => compileCode(code), [code]);
  const imageMediaIds = useMemo(() => paramsSchema.filter((parameter) => parameter.type === "image").map((parameter) => params[parameter.key]).filter((value): value is string => typeof value === "string" && Boolean(value)), [params, paramsSchema]);
  const mediaUrls = useMemo(() => Object.fromEntries(imageMediaIds.flatMap((id) => {
    const asset = assets.find((item) => item.id === id && item.contentType.startsWith("image/"));
    return asset ? [[id, asset.previewUrl]] : [];
  })), [assets, imageMediaIds]);
  const urlKey = JSON.stringify(Object.entries(mediaUrls).sort(([a], [b]) => a.localeCompare(b)));
  const imagesReady = readyImageKey === urlKey;
  useEffect(() => {
    let active = true;
    void Promise.all([preloadCodeImages(Object.values(mediaUrls)), ...fonts.map((family) => document.fonts.load(`16px "${family.replaceAll('"', "")}"`).catch(() => []))]).then(() => {
      if (active) setReadyImageKey((current) => current === urlKey ? current : urlKey);
    });
    return () => { active = false; };
  }, [urlKey, fonts.join("\u0000")]);
  useEffect(() => {
    const canvas = ref.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context || !imagesReady) return;
    canvas.width = width; canvas.height = height;
    context.clearRect(0, 0, width, height);
    if (!compiled.ok) {
      setRenderError((current) => current === compiled.error.message ? current : compiled.error.message);
      return;
    }
    try {
      compiled.draw({ ctx: context, t: time, u: Math.max(0, Math.min(1, time / Math.max(0.001, duration))), w: width, h: height, p: Object.freeze({ ...params }), M: createEditorCodeHelpers(mediaUrls) });
      setRenderError((current) => current ? "" : current);
    }
    catch (error) {
      const message = error instanceof Error ? error.message : "render error";
      const signature = `${code}\u0000${message}`;
      setRenderError((current) => current === message ? current : message);
      if (lastError.current !== signature) {
        console.error("Editor code element stopped:", message);
        lastError.current = signature;
      }
    }
  }, [compiled, params, time, duration, width, height, imagesReady, urlKey]);
  return <>
    <canvas ref={ref} aria-hidden="true" style={{ display: "block", width: "100%", height: "100%", pointerEvents: "none" }} />
    {renderError && <span role="status" title={renderError} style={{ position: "absolute", left: 8, top: 8, maxWidth: "calc(100% - 16px)", padding: "4px 7px", borderRadius: 6, color: "#fff", background: "rgba(127, 29, 29, .92)", font: "12px/1.35 sans-serif", pointerEvents: "none" }}>Code preview error: {renderError}</span>}
  </>;
}
