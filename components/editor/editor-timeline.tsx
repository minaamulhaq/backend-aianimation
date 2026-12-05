"use client";

import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, AudioLines, Code2, Film, Magnet, Music2, Plus, Shapes, Type, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { editorAssetKind, getEditorOverlayLanes, getEditorOverlayOrder, type EditorAsset, type EditorClip, type EditorDocument, type EditorOverlay, type EditorSection, type EditorTrack } from "@/lib/editor/document";
import { MOTION_MEDIA_MIME, resolveMotionMediaDrop } from "@/lib/editor/media-drop";

const HEADER_WIDTH = 248;
const TRACK_HEIGHT = 40;
const TRACK_GAP = 5;
const TRACK_ROW_STEP = TRACK_HEIGHT + TRACK_GAP;

function timeLabel(frame: number, fps: number) {
  const seconds = Math.max(0, frame / fps);
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
}

function snapBoundary(value: number, points: number[], tolerance: number) {
  let nearest: number | null = null;
  let distance = tolerance + 1;
  for (const point of points) {
    const nextDistance = Math.abs(point - value);
    if (nextDistance < distance) { nearest = point; distance = nextDistance; }
  }
  return nearest === null ? { value, snapped: null as number | null } : { value: nearest, snapped: nearest };
}

function snapClipStart(value: number, duration: number, points: number[], tolerance: number) {
  const startSnap = snapBoundary(value, points, tolerance);
  const endSnap = snapBoundary(value + duration, points, tolerance);
  const startDistance = Math.abs(startSnap.value - value);
  const endDistance = Math.abs(endSnap.value - (value + duration));
  if (startSnap.snapped !== null && startDistance <= endDistance) return { start: Math.max(0, startSnap.value), marker: startSnap.snapped };
  if (endSnap.snapped !== null) return { start: Math.max(0, endSnap.value - duration), marker: endSnap.snapped };
  return { start: Math.max(0, value), marker: null };
}

type Props = {
  document: EditorDocument;
  assets: Array<EditorAsset & { previewUrl?: string }>;
  selectedClipId: string;
  selectedOverlayId: string;
  fps: number;
  currentFrame: number;
  collapsed: boolean;
  pixelsPerSecond: number;
  onSelect: (clipId: string) => void;
  onSelectOverlay: (overlayId: string) => void;
  onSeek: (frame: number) => void;
  onMove: (clipId: string, startFrame: number, trackId: string) => void;
  onTrim: (clipId: string, trimStartFrame: number, durationInFrames: number, startFrame: number) => void;
  onMoveOverlay: (overlayId: string, startFrame: number) => void;
  onMoveOverlayLayer: (overlayId: string, direction: "up" | "down") => void;
  onAddClip: (assetId: string, trackId: string | undefined, startFrame: number) => void;
  onRemoveClip: (clipId: string) => void;
  onAddTrack: (kind: EditorTrack["kind"]) => void;
  onSectionsChange: (sections: EditorSection[]) => void;
};

export function EditorTimeline({ document, assets, selectedClipId, selectedOverlayId, fps, currentFrame, collapsed, pixelsPerSecond, onSelect, onSelectOverlay, onSeek, onMove, onTrim, onMoveOverlay, onMoveOverlayLayer, onAddClip, onRemoveClip, onAddTrack, onSectionsChange }: Props) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const laneRefs = useRef(new Map<string, HTMLDivElement>());
  const [viewportWidth, setViewportWidth] = useState(0);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [snapFrame, setSnapFrame] = useState<number | null>(null);
  const sectionDrag = useRef<{ start: number; end: number } | null>(null);
  const [sectionDraft, setSectionDraft] = useState<{ start: number; end: number } | null>(null);
  const clipsEnd = Math.max(1, ...document.clips.map((clip) => clip.startFrame + clip.durationInFrames), ...document.overlays.map((overlay) => overlay.startFrame + overlay.durationInFrames), ...document.sections.map((section) => section.endFrame));
  const headerWidth = viewportWidth === 0 ? HEADER_WIDTH : viewportWidth < 700 ? 96 : viewportWidth < 1100 ? 160 : HEADER_WIDTH;
  const contentWidth = Math.max(viewportWidth - headerWidth, (clipsEnd / fps + 4) * pixelsPerSecond);
  const pixelsPerFrame = pixelsPerSecond / fps;
  const trackIds = document.tracks.length ? document.tracks : [{ id: "video-1", name: "Video 1", kind: "video" as const }];
  const overlayLanes = getEditorOverlayLanes(document.overlays);
  const videoTracks = trackIds.filter((track) => track.kind === "video");
  const selectedTimelineClip = document.clips.find((clip) => clip.id === selectedClipId);
  const selectedOverlayLayerIndex = getEditorOverlayOrder(document.overlays).findIndex((overlay) => overlay.id === selectedOverlayId);
  const selectedTrackIndex = selectedTimelineClip ? videoTracks.findIndex((track) => track.id === selectedTimelineClip.trackId) : -1;
  const trackAbove = selectedTrackIndex > 0 ? videoTracks[selectedTrackIndex - 1] : undefined;
  const trackBelow = selectedTrackIndex >= 0 ? videoTracks[selectedTrackIndex + 1] : undefined;
  const snapPoints = [0, currentFrame, ...document.clips.flatMap((clip) => [clip.startFrame, clip.startFrame + clip.durationInFrames]), ...document.overlays.flatMap((overlay) => [overlay.startFrame, overlay.startFrame + overlay.durationInFrames]), ...document.sections.flatMap((section) => [section.startFrame, section.endFrame])];
  const snapTolerance = Math.max(3, Math.round(fps * 0.18));
  const rulerStep = pixelsPerSecond < 30 ? 5 : pixelsPerSecond < 68 ? 2 : 1;
  const rulerTicks = Array.from({ length: Math.ceil(clipsEnd / fps / rulerStep) + 1 }, (_, index) => index * rulerStep).filter((second) => second * pixelsPerSecond <= contentWidth);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const update = () => setViewportWidth((current) => viewport.clientWidth === current ? current : viewport.clientWidth);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, []);

  const trackAtY = useCallback((clientY: number, kind: EditorTrack["kind"]) => {
    const compatibleLanes = trackIds.filter((track) => track.kind === kind);
    let nearest: string | null = null;
    let distance = Number.POSITIVE_INFINITY;
    for (const track of compatibleLanes) {
      const lane = laneRefs.current.get(track.id);
      if (!lane) continue;
      const bounds = lane.getBoundingClientRect();
      const nextDistance = clientY < bounds.top ? bounds.top - clientY : clientY > bounds.bottom ? clientY - bounds.bottom : 0;
      if (nextDistance < distance) { nearest = track.id; distance = nextDistance; }
    }
    return distance <= TRACK_ROW_STEP ? nearest : null;
  }, [trackIds]);

  function snapDropFrame(value: number) {
    return snapEnabled ? snapBoundary(value, snapPoints, snapTolerance).value : Math.max(0, value);
  }

  function seekFromPointer(event: React.PointerEvent<HTMLDivElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    const scrollLeft = viewportRef.current?.scrollLeft ?? 0;
    const frame = Math.max(0, Math.round((event.clientX - bounds.left + scrollLeft - headerWidth) / pixelsPerFrame));
    onSeek(Math.min(clipsEnd, frame));
  }
  function beginScrub(event: React.PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    seekFromPointer(event);
  }
  function continueScrub(event: React.PointerEvent<HTMLDivElement>) {
    if (event.buttons === 1) seekFromPointer(event);
  }

  return <section className={`editor-timeline ${collapsed ? "is-collapsed" : ""}`} aria-label="Timeline">
    <div className="editor-timeline-heading">
      <div><strong>Timeline</strong><span>{document.clips.length} clips · {trackIds.length + overlayLanes.length} tracks</span></div>
      <div className="editor-timeline-track-actions">
        {selectedTimelineClip && <>
          <Button variant="ghost" size="icon" type="button" title={trackAbove ? `Move clip to ${trackAbove.name}` : "No video track above"} aria-label="Move selected clip to track above" disabled={!trackAbove} onClick={() => trackAbove && onMove(selectedTimelineClip.id, selectedTimelineClip.startFrame, trackAbove.id)}><ArrowUp size={14} /></Button>
          <Button variant="ghost" size="icon" type="button" title={trackBelow ? `Move clip to ${trackBelow.name}` : "No video track below"} aria-label="Move selected clip to track below" disabled={!trackBelow} onClick={() => trackBelow && onMove(selectedTimelineClip.id, selectedTimelineClip.startFrame, trackBelow.id)}><ArrowDown size={14} /></Button>
        </>}
        {selectedOverlayLayerIndex >= 0 && <>
          <Button variant="ghost" size="icon" type="button" title="Move selected layer up in the timeline (behind lower rows)" aria-label="Move selected layer up in timeline" disabled={selectedOverlayLayerIndex === 0} onClick={() => onMoveOverlayLayer(selectedOverlayId, "up")}><ArrowUp size={14} /></Button>
          <Button variant="ghost" size="icon" type="button" title="Move selected layer down in the timeline (in front of higher rows)" aria-label="Move selected layer down in timeline" disabled={selectedOverlayLayerIndex === document.overlays.length - 1} onClick={() => onMoveOverlayLayer(selectedOverlayId, "down")}><ArrowDown size={14} /></Button>
        </>}
        <Button variant="ghost" size="sm" type="button" title="Add video track" onClick={() => onAddTrack("video")}><Plus size={14} /><Film size={14} /> Track</Button>
        <Button variant="ghost" size="icon" type="button" title="Add audio track" aria-label="Add audio track" onClick={() => onAddTrack("audio")}><AudioLines size={15} /></Button>
        <Button variant="ghost" size="icon" type="button" className={snapEnabled ? "is-snap-active" : ""} aria-label={`Snapping ${snapEnabled ? "on" : "off"}`} aria-pressed={snapEnabled} title={`Snapping ${snapEnabled ? "on" : "off"}`} onClick={() => { setSnapEnabled((enabled) => !enabled); setSnapFrame(null); }}><Magnet size={15} /></Button>
      </div>
    </div>
    {!collapsed && <div className="editor-timeline-scroll" ref={viewportRef}>
      <div className="editor-timeline-content" style={{ width: headerWidth + contentWidth }}>
        <div className="editor-timeline-ruler" style={{ width: headerWidth + contentWidth }} onPointerDown={beginScrub} onPointerMove={continueScrub}>
          <div className="editor-timeline-track-label is-ruler" style={{ width: headerWidth }}>TRACKS</div>
          <div className="editor-timeline-ruler-axis" style={{ width: contentWidth, backgroundSize: `${pixelsPerSecond}px 100%` }}>
            {rulerTicks.map((second) => <span key={second} style={{ left: second * pixelsPerSecond }}>{timeLabel(second * fps, fps)}</span>)}
          </div>
        </div>
        <div className="editor-timeline-section-row" style={{ width: headerWidth + contentWidth }}>
          <div className="editor-timeline-track-label editor-timeline-section-label" style={{ width: headerWidth }}><span>SECTIONS</span><Music2 size={13} /></div>
          <div className={`editor-timeline-section-lane ${sectionDraft ? "has-section-draft" : ""}`} style={{ width: contentWidth, backgroundSize: `${pixelsPerSecond}px 100%`, "--section-draft-left": sectionDraft ? `${sectionDraft.start * pixelsPerFrame}px` : undefined, "--section-draft-width": sectionDraft ? `${Math.max(4, (sectionDraft.end - sectionDraft.start) * pixelsPerFrame)}px` : undefined } as React.CSSProperties} onPointerDown={(event) => {
            if (event.button !== 0 || event.target !== event.currentTarget) return;
            event.preventDefault();
            const bounds = event.currentTarget.getBoundingClientRect();
            const frame = Math.max(0, Math.round((event.clientX - bounds.left) / pixelsPerFrame));
            event.currentTarget.setPointerCapture(event.pointerId);
            sectionDrag.current = { start: snapDropFrame(frame), end: snapDropFrame(frame) };
            setSectionDraft(sectionDrag.current);
          }} onPointerMove={(event) => {
            if (!sectionDrag.current || event.buttons !== 1) return;
            const bounds = event.currentTarget.getBoundingClientRect();
            const frame = Math.max(0, Math.round((event.clientX - bounds.left) / pixelsPerFrame));
            sectionDrag.current.end = snapDropFrame(frame);
            setSectionDraft({ start: Math.min(sectionDrag.current.start, sectionDrag.current.end), end: Math.max(sectionDrag.current.start, sectionDrag.current.end) });
          }} onPointerUp={(event) => {
            if (!sectionDrag.current) return;
            const { start, end } = sectionDrag.current;
            sectionDrag.current = null;
            setSectionDraft(null);
            if (Math.abs(end - start) >= Math.max(1, Math.round(fps / 4))) onSectionsChange([...document.sections, { id: crypto.randomUUID(), name: `Section ${document.sections.length + 1}`, startFrame: Math.min(start, end), endFrame: Math.max(start, end), color: ["#8b5cf6", "#397bfa", "#24bfa5", "#f59e0b", "#ec4899"][document.sections.length % 5] }]);
          }} onPointerCancel={() => { sectionDrag.current = null; setSectionDraft(null); }}>
            {document.sections.map((section) => <TimelineSection key={section.id} section={section} pixelsPerFrame={pixelsPerFrame} fps={fps} snapEnabled={snapEnabled} snapPoints={snapPoints.filter((point) => point < section.startFrame || point > section.endFrame)} snapTolerance={snapTolerance} onRename={(name) => onSectionsChange(document.sections.map((item) => item.id === section.id ? { ...item, name } : item))} onResize={(startFrame, endFrame) => onSectionsChange(document.sections.map((item) => item.id === section.id ? { ...item, startFrame, endFrame } : item))} onDelete={() => onSectionsChange(document.sections.filter((item) => item.id !== section.id))} />)}
          </div>
        </div>
        <div className="editor-timeline-tracks" style={{ width: headerWidth + contentWidth }}>
          <div className="editor-timeline-grid" aria-hidden="true" style={{ left: headerWidth, width: contentWidth, backgroundSize: `${pixelsPerSecond}px 100%` }} />
          {trackIds.map((track) => <div className="editor-timeline-track-row" key={track.id} style={{ width: headerWidth + contentWidth, height: TRACK_HEIGHT, marginBottom: TRACK_GAP }}>
            <div className="editor-timeline-track-label" style={{ width: headerWidth }}>{track.kind === "audio" ? <AudioLines size={14} /> : <Film size={14} />}<span>{track.name}</span></div>
            <div className={`editor-timeline-lane ${track.kind === "video" ? "is-video-track" : "is-audio-track"}`} ref={(element) => { if (element) laneRefs.current.set(track.id, element); else laneRefs.current.delete(track.id); }} style={{ width: contentWidth, height: TRACK_HEIGHT }} onPointerDown={(event) => { if (event.target === event.currentTarget) beginScrub(event); }} onPointerMove={(event) => { if (event.target === event.currentTarget) continueScrub(event); }} onDragOver={(event) => { if (event.dataTransfer.types.includes(MOTION_MEDIA_MIME)) event.preventDefault(); }} onDrop={(event) => {
              const bounds = event.currentTarget.getBoundingClientRect();
              const frame = Math.max(0, Math.round((event.clientX - bounds.left) / pixelsPerFrame));
              const drop = resolveMotionMediaDrop(event.dataTransfer.getData(MOTION_MEDIA_MIME), assets, { id: track.id, kind: track.kind }, snapDropFrame(frame));
              if (!drop) return;
              event.preventDefault();
              onAddClip(drop.assetId, drop.trackId, drop.startFrame);
            }}>
              {document.clips.filter((clip) => clip.trackId === track.id).map((clip) => {
                const asset = assets.find((item) => item.id === clip.assetId);
                if (!asset) return null;
                return <Fragment key={clip.id}><TimelineClip clip={clip} asset={asset} selected={clip.id === selectedClipId} pixelsPerFrame={pixelsPerFrame} fps={fps} trackIndex={trackIds.findIndex((item) => item.id === track.id)} trackIndexForId={(id) => trackIds.findIndex((item) => item.id === id)} snapEnabled={snapEnabled} snapPoints={snapPoints.filter((point) => point < clip.startFrame || point > clip.startFrame + clip.durationInFrames)} snapTolerance={snapTolerance} trackAtY={trackAtY} onSnap={setSnapFrame} onSelect={onSelect} onSeek={onSeek} onMove={onMove} onTrim={onTrim} />{clip.id === selectedClipId && <button type="button" className="editor-timeline-clip-delete" title="Remove clip from timeline" aria-label={`Remove ${asset.name} from timeline`} style={{ left: (clip.startFrame + clip.durationInFrames) * pixelsPerFrame - 18 }} onPointerDown={(event) => event.stopPropagation()} onClick={() => onRemoveClip(clip.id)}><X size={11} /></button>}</Fragment>;
              })}
            </div>
          </div>)}
          {overlayLanes.map((lane, laneIndex) => <div className={`editor-timeline-track-row editor-overlay-track-row ${lane.kind === "code" ? "is-code-track" : ""}`} key={`overlay-track-${laneIndex}`} style={{ width: headerWidth + contentWidth, height: TRACK_HEIGHT, marginBottom: TRACK_GAP }}>
            <div className="editor-timeline-track-label" title={lane.items.map((overlay) => overlay.name).join(", ")} style={{ width: headerWidth }}>{lane.kind === "code" ? <Code2 size={14} /> : lane.kind === "text" ? <Type size={14} /> : <Shapes size={14} />}<span>{lane.kind === "code" ? `Code ${overlayLanes.slice(0, laneIndex + 1).filter((item) => item.kind === "code").length}` : `Layer ${laneIndex + 1}`}</span></div>
            <div className="editor-timeline-lane editor-overlay-lane" style={{ width: contentWidth, height: TRACK_HEIGHT }} onPointerDown={(event) => { if (event.target === event.currentTarget) beginScrub(event); }} onPointerMove={(event) => { if (event.target === event.currentTarget) continueScrub(event); }}>
              {lane.items.map((overlay) => <TimelineOverlay key={overlay.id} overlay={overlay} selected={selectedOverlayId === overlay.id} isCode={lane.kind === "code"} pixelsPerFrame={pixelsPerFrame} fps={fps} snapEnabled={snapEnabled} snapPoints={snapPoints.filter((point) => point < overlay.startFrame || point > overlay.startFrame + overlay.durationInFrames)} snapTolerance={snapTolerance} onSnap={setSnapFrame} onSelect={onSelectOverlay} onMove={onMoveOverlay} />)}
            </div>
          </div>)}
          <div className="editor-timeline-playhead" style={{ left: headerWidth + currentFrame * pixelsPerFrame, height: (trackIds.length + overlayLanes.length) * (TRACK_HEIGHT + TRACK_GAP) }} />
          {snapFrame !== null && <div className="editor-timeline-snap-guide" style={{ left: headerWidth + snapFrame * pixelsPerFrame, height: (trackIds.length + overlayLanes.length) * (TRACK_HEIGHT + TRACK_GAP) }} />}
        </div>
      </div>
    </div>}
  </section>;
}

function TimelineSection({ section, pixelsPerFrame, fps, snapEnabled, snapPoints, snapTolerance, onRename, onResize, onDelete }: {
  section: EditorSection; pixelsPerFrame: number; fps: number; snapEnabled: boolean; snapPoints: number[]; snapTolerance: number;
  onRename: (name: string) => void; onResize: (startFrame: number, endFrame: number) => void; onDelete: () => void;
}) {
  const drag = useRef<{ edge: "start" | "end"; x: number; start: number; end: number } | null>(null);
  const [preview, setPreview] = useState<{ start: number; end: number } | null>(null);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(section.name);
  const shown = preview ?? { start: section.startFrame, end: section.endFrame };
  const resize = (edge: "start" | "end", event: React.PointerEvent<HTMLButtonElement>) => {
    event.preventDefault(); event.stopPropagation(); event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { edge, x: event.clientX, start: section.startFrame, end: section.endFrame };
  };
  const move = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (!drag.current || event.buttons !== 1) return;
    const delta = Math.round((event.clientX - drag.current.x) / pixelsPerFrame);
    const minimum = Math.max(1, Math.round(fps / 4));
    if (drag.current.edge === "start") {
      const candidate = Math.max(0, Math.min(drag.current.end - minimum, drag.current.start + delta));
      const snapped = snapEnabled ? snapBoundary(candidate, snapPoints, snapTolerance).value : candidate;
      setPreview({ start: Math.max(0, Math.min(drag.current.end - minimum, snapped)), end: drag.current.end });
    } else {
      const candidate = Math.max(drag.current.start + minimum, drag.current.end + delta);
      const snapped = snapEnabled ? snapBoundary(candidate, snapPoints, snapTolerance).value : candidate;
      setPreview({ start: drag.current.start, end: Math.max(drag.current.start + minimum, snapped) });
    }
  };
  const finish = () => { if (drag.current && preview) onResize(preview.start, preview.end); drag.current = null; setPreview(null); };
  return <div className="editor-timeline-section" title={`${section.name} · ${timeLabel(shown.start, fps)}–${timeLabel(shown.end, fps)}`} style={{ left: shown.start * pixelsPerFrame, width: Math.max(28, (shown.end - shown.start) * pixelsPerFrame), background: `color-mix(in srgb, ${section.color} 24%, var(--ed-panel))`, borderColor: section.color }}>
    <button type="button" className="editor-timeline-section-handle is-start" aria-label={`Resize start of ${section.name}`} onPointerDown={(event) => resize("start", event)} onPointerMove={move} onPointerUp={finish} onPointerCancel={finish} />
    {editing ? <input autoFocus value={name} aria-label="Section name" onChange={(event) => setName(event.target.value)} onBlur={() => { const next = name.trim(); if (next) onRename(next); else setName(section.name); setEditing(false); }} onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); if (event.key === "Escape") { setName(section.name); setEditing(false); } }} onPointerDown={(event) => event.stopPropagation()} /> : <button type="button" className="editor-timeline-section-name" onDoubleClick={() => setEditing(true)} onClick={(event) => event.stopPropagation()}>{section.name}</button>}
    <button type="button" className="editor-timeline-section-delete" aria-label={`Delete ${section.name}`} title="Delete section" onPointerDown={(event) => event.stopPropagation()} onClick={onDelete}><X size={11} /></button>
    <button type="button" className="editor-timeline-section-handle is-end" aria-label={`Resize end of ${section.name}`} onPointerDown={(event) => resize("end", event)} onPointerMove={move} onPointerUp={finish} onPointerCancel={finish} />
  </div>;
}

function TimelineOverlay({ overlay, selected, isCode, pixelsPerFrame, fps, snapEnabled, snapPoints, snapTolerance, onSnap, onSelect, onMove }: {
  overlay: EditorOverlay; selected: boolean; isCode: boolean; pixelsPerFrame: number; fps: number;
  snapEnabled: boolean; snapPoints: number[]; snapTolerance: number; onSnap: (frame: number | null) => void;
  onSelect: (id: string) => void; onMove: (id: string, startFrame: number) => void;
}) {
  const drag = useRef<{ x: number; start: number } | null>(null);
  const [previewStart, setPreviewStart] = useState<number | null>(null);
  const start = previewStart ?? overlay.startFrame;
  return <button type="button" aria-label={`${isCode ? "Code element" : "Layer"}: ${overlay.name}, ${timeLabel(overlay.durationInFrames, fps)}`} aria-pressed={selected} className={`editor-timeline-overlay ${isCode ? "is-code" : ""} ${selected ? "is-selected" : ""}`} style={{ left: start * pixelsPerFrame, width: Math.max(34, overlay.durationInFrames * pixelsPerFrame), background: isCode ? "#4bc4ad" : overlay.accentColor }} onPointerDown={(event) => {
    if (event.button !== 0) return;
    event.preventDefault(); event.stopPropagation(); onSelect(overlay.id); event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, start: overlay.startFrame };
  }} onPointerMove={(event) => {
    if (!drag.current || event.buttons !== 1) return;
    const candidate = Math.max(0, drag.current.start + Math.round((event.clientX - drag.current.x) / pixelsPerFrame));
    const snapped = snapEnabled ? snapClipStart(candidate, overlay.durationInFrames, snapPoints, snapTolerance) : { start: candidate, marker: null };
    setPreviewStart(snapped.start);
    onSnap(snapped.marker);
  }} onPointerUp={() => {
    if (drag.current && previewStart !== null) onMove(overlay.id, previewStart);
    drag.current = null; setPreviewStart(null); onSnap(null);
  }} onPointerCancel={() => { drag.current = null; setPreviewStart(null); onSnap(null); }}>{isCode && <Code2 size={12} className="editor-timeline-code-icon" />}<span>{overlay.name}</span><small>{timeLabel(overlay.durationInFrames, fps)}</small></button>;
}

function TimelineClip({ clip, asset, selected, pixelsPerFrame, fps, trackIndex, trackIndexForId, snapEnabled, snapPoints, snapTolerance, trackAtY, onSnap, onSelect, onSeek, onMove, onTrim }: {
  clip: EditorClip; asset: EditorAsset & { previewUrl?: string }; selected: boolean; pixelsPerFrame: number; fps: number;
  trackIndex: number; trackIndexForId: (trackId: string) => number; snapEnabled: boolean; snapPoints: number[]; snapTolerance: number;
  trackAtY: (clientY: number, kind: EditorTrack["kind"]) => string | null; onSnap: (frame: number | null) => void;
  onSelect: (clipId: string) => void; onSeek: (frame: number) => void; onMove: (clipId: string, startFrame: number, trackId: string) => void;
  onTrim: (clipId: string, trimStartFrame: number, durationInFrames: number, startFrame: number) => void;
}) {
  const drag = useRef<{ mode: "move" | "start" | "end"; x: number; start: number; trim: number; duration: number; trackId: string } | null>(null);
  const [preview, setPreview] = useState<{ start: number; trim: number; duration: number; trackId: string } | null>(null);
  const shown = preview ?? { start: clip.startFrame, trim: clip.trimStartFrame, duration: clip.durationInFrames, trackId: clip.trackId };
  const trackKind = editorAssetKind(asset) === "audio" ? "audio" : "video";
  const begin = (mode: "move" | "start" | "end", event: React.PointerEvent<HTMLButtonElement | HTMLSpanElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    onSelect(clip.id);
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { mode, x: event.clientX, start: clip.startFrame, trim: clip.trimStartFrame, duration: clip.durationInFrames, trackId: clip.trackId };
  };
  const move = (event: React.PointerEvent<HTMLButtonElement | HTMLSpanElement>) => {
    const active = drag.current;
    if (!active) return;
    const frames = Math.round((event.clientX - active.x) / pixelsPerFrame);
    if (active.mode === "move") {
      const targetTrackId = trackAtY(event.clientY, trackKind) ?? active.trackId;
      const candidate = Math.max(0, active.start + frames);
      const snapped = snapEnabled ? snapClipStart(candidate, active.duration, snapPoints, snapTolerance) : { start: candidate, marker: null };
      setPreview({ start: snapped.start, trim: active.trim, duration: active.duration, trackId: targetTrackId });
      onSnap(snapped.marker);
    }
    if (active.mode === "start") {
      const rate = clip.playbackRate ?? 1;
      const candidate = Math.max(active.start - Math.min(active.start, Math.floor(active.trim / rate)), Math.min(active.start + active.duration - 1, active.start + frames));
      const snapped = snapEnabled ? snapBoundary(candidate, snapPoints, snapTolerance) : { value: candidate, snapped: null };
      const nextStart = Math.max(active.start - Math.min(active.start, active.trim), Math.min(active.start + active.duration - 1, snapped.value));
      const delta = nextStart - active.start;
      setPreview({ start: nextStart, trim: Math.max(0, active.trim + Math.round(delta * rate)), duration: active.duration - delta, trackId: active.trackId });
      onSnap(snapped.snapped);
    }
    if (active.mode === "end") {
      const maxDuration = Math.max(1, Math.floor((asset.durationInFrames - active.trim) / (clip.playbackRate ?? 1)));
      const maxEnd = active.start + maxDuration;
      const candidate = Math.max(active.start + 1, Math.min(maxEnd, active.start + active.duration + frames));
      const snapped = snapEnabled ? snapBoundary(candidate, snapPoints, snapTolerance) : { value: candidate, snapped: null };
      const end = Math.max(active.start + 1, Math.min(maxEnd, snapped.value));
      setPreview({ start: active.start, trim: active.trim, duration: end - active.start, trackId: active.trackId });
      onSnap(snapped.snapped);
    }
  };
  const finish = (event: React.PointerEvent<HTMLButtonElement | HTMLSpanElement>) => {
    const active = drag.current;
    const value = preview;
    drag.current = null;
    setPreview(null);
    onSnap(null);
    if (!active) return;
    if (active.mode === "move" && !value && Math.abs(event.clientX - active.x) <= 3) {
      onSeek(active.start + Math.round((event.clientX - active.x) / pixelsPerFrame));
      return;
    }
    if (!value) return;
    if (active.mode === "move") onMove(clip.id, value.start, trackAtY(event.clientY, trackKind) ?? value.trackId);
    else onTrim(clip.id, value.trim, value.duration, value.start);
  };
  const cancel = () => { drag.current = null; setPreview(null); onSnap(null); };
  const visualTrackIndex = trackIndexForId(shown.trackId);

  const thumbnail = asset.thumbnailDataUrl ?? (editorAssetKind(asset) === "image" ? asset.previewUrl : undefined);
  const fallbackBackground = editorAssetKind(asset) === "audio" ? "linear-gradient(135deg,#22c55eaa,#0f766e)" : "linear-gradient(135deg,#6b3fa0,#252536)";
  return <button type="button" aria-label={`${clip.name ?? asset.name}, ${timeLabel(clip.durationInFrames, fps)}`} aria-pressed={selected} className={`editor-timeline-clip ${editorAssetKind(asset)} ${selected ? "is-selected" : ""}`} style={{ left: shown.start * pixelsPerFrame, width: Math.max(28, shown.duration * pixelsPerFrame), transform: `translateY(${(visualTrackIndex - trackIndex) * TRACK_ROW_STEP}px)`, backgroundImage: thumbnail ? `linear-gradient(90deg,#1f293766,#1f293733),url("${thumbnail}")` : fallbackBackground }} onPointerDown={(event) => begin("move", event)} onPointerMove={move} onPointerUp={finish} onPointerCancel={cancel}>
    <span className="editor-timeline-trim-handle is-start" aria-hidden="true" onPointerDown={(event) => begin("start", event)} onPointerMove={move} onPointerUp={finish} />
    <span className="editor-timeline-clip-name">{clip.name ?? asset.name}</span>
    <span className="editor-timeline-clip-duration">{timeLabel(shown.duration, fps)}</span>
    <span className="editor-timeline-trim-handle is-end" aria-hidden="true" onPointerDown={(event) => begin("end", event)} onPointerMove={move} onPointerUp={finish} onPointerCancel={cancel} />
  </button>;
}
