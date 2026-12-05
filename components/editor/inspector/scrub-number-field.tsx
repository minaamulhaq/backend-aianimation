"use client";

import { useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { Input } from "@/components/ui/input";

type ScrubNumberFieldProps = {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  decimals?: number;
  onCommit: (value: number) => void;
};

/** A compact inspector row whose label can be dragged to scrub the value. */
export function ScrubNumberField({ label, value, min, max, step = 1, unit, decimals = 0, onCommit }: ScrubNumberFieldProps) {
  const [draft, setDraft] = useState<number | null>(null);
  const [inputDraft, setInputDraft] = useState<string | null>(null);
  const drag = useRef<{ x: number; value: number; current: number; moved: boolean } | null>(null);
  const shownValue = draft ?? value;
  const clamp = (next: number) => Math.max(min, Math.min(max, Number(next.toFixed(decimals))));

  const startScrub = (event: ReactPointerEvent<HTMLSpanElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, value, current: value, moved: false };
  };
  const scrub = (event: ReactPointerEvent<HTMLSpanElement>) => {
    const state = drag.current;
    if (!state || (event.buttons !== 1 && event.pointerType !== "touch")) return;
    const delta = event.clientX - state.x;
    state.moved ||= Math.abs(delta) >= 2;
    const increments = Math.trunc(delta / 3);
    const next = clamp(state.value + increments * step);
    if (next !== state.current) {
      state.current = next;
      setDraft(next);
    }
  };
  const finishScrub = (event: ReactPointerEvent<HTMLSpanElement>) => {
    const state = drag.current;
    drag.current = null;
    setDraft(null);
    if (state?.moved && state.current !== value) onCommit(state.current);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };
  const adjustByKeyboard = (event: ReactKeyboardEvent<HTMLSpanElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight" && event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const direction = event.key === "ArrowLeft" || event.key === "ArrowDown" ? -1 : 1;
    onCommit(clamp(value + direction * step * (event.shiftKey ? 10 : 1)));
  };

  return (
    <div className="editor-clip-field editor-scrub-field">
      <span
        className="editor-scrub-label"
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={shownValue}
        aria-valuetext={`${shownValue}${unit ? ` ${unit}` : ""}`}
        title="Drag left or right to adjust; use arrow keys for precise changes"
        onPointerDown={startScrub}
        onPointerMove={scrub}
        onPointerUp={finishScrub}
        onPointerCancel={() => { drag.current = null; setDraft(null); }}
        onKeyDown={adjustByKeyboard}
      >{label}</span>
      <div className="editor-number-value">
        <Input
          type="number"
          min={min}
          max={max}
          step={step}
          value={inputDraft ?? (decimals ? shownValue.toFixed(decimals) : shownValue)}
          aria-label={`${label} value`}
          onChange={(event) => setInputDraft(event.target.value)}
          onBlur={() => {
            if (inputDraft !== null) {
              const parsed = Number(inputDraft);
              if (inputDraft.trim() && Number.isFinite(parsed)) onCommit(clamp(parsed));
              setInputDraft(null);
            }
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
            if (event.key === "Escape") setInputDraft(null);
          }}
        />
        {unit && <span>{unit}</span>}
      </div>
    </div>
  );
}
