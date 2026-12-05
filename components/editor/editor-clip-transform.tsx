"use client";

import { useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { EditorClip } from "@/lib/editor/document";

type Transform = NonNullable<EditorClip["transform"]>;

export function EditorClipTransform({ clip, selected, currentFrame, onSelect, onUpdate }: {
  clip: EditorClip;
  selected: boolean;
  currentFrame: number;
  onSelect: (id: string) => void;
  onUpdate: (id: string, transform: Transform) => void;
}) {
  const initial = { x: 0, y: 0, width: 100, height: 100, scale: 1, rotation: 0, opacity: 1, ...clip.transform };
  const [preview, setPreview] = useState<Transform | null>(null);
  const drag = useRef<{ pointerX: number; pointerY: number; width: number; height: number; start: Transform; next: Transform; mode: "move" | "resize" } | null>(null);
  const active = currentFrame >= clip.startFrame && currentFrame < clip.startFrame + clip.durationInFrames;

  if (!selected || !active) return null;
  const transform = preview ?? initial;

  const begin = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    onSelect(clip.id);
    const rect = event.currentTarget.parentElement?.getBoundingClientRect();
    if (!rect) return;
    const mode = (event.target as HTMLElement).dataset.resize === "true" ? "resize" : "move";
    drag.current = { pointerX: event.clientX, pointerY: event.clientY, width: rect.width, height: rect.height, start: initial, next: initial, mode };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const move = (event: ReactPointerEvent<HTMLDivElement>) => {
    const state = drag.current;
    if (!state || event.buttons !== 1) return;
    const dx = (event.clientX - state.pointerX) / state.width * 100;
    const dy = (event.clientY - state.pointerY) / state.height * 100;
    const next = state.mode === "resize"
      ? { ...state.start, width: clamp(state.start.width + dx, 1, 300), height: clamp(state.start.height + dy, 1, 300) }
      : { ...state.start, x: clamp(state.start.x + dx, -100, 100), y: clamp(state.start.y + dy, -100, 100) };
    state.next = next;
    setPreview(next);
  };

  const finish = (event: ReactPointerEvent<HTMLDivElement>) => {
    const state = drag.current;
    drag.current = null;
    setPreview(null);
    if (state && (state.next.x !== state.start.x || state.next.y !== state.start.y || state.next.width !== state.start.width || state.next.height !== state.start.height)) onUpdate(clip.id, state.next);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label="Move selected video. Drag the corner handle to resize."
      className="editor-clip-canvas-transform"
      style={{ left: `${transform.x}%`, top: `${transform.y}%`, width: `${transform.width}%`, height: `${transform.height}%`, opacity: transform.opacity, transform: `scale(${transform.scale}) rotate(${transform.rotation}deg)` }}
      onPointerDown={begin}
      onPointerMove={move}
      onPointerUp={finish}
      onPointerCancel={() => { drag.current = null; setPreview(null); }}
      onKeyDown={(event) => {
        if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)) return;
        event.preventDefault();
        const step = event.shiftKey ? 5 : 1;
        const next = { ...initial, x: clamp(initial.x + (event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0), -100, 100), y: clamp(initial.y + (event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0), -100, 100) };
        onUpdate(clip.id, next);
      }}
    >
      <span className="editor-clip-transform-label">Move video</span>
      <span className="editor-clip-transform-handle" data-resize="true" aria-hidden="true" />
    </div>
  );
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}
