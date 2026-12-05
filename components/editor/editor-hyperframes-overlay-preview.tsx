"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { EditorOverlay } from "@/lib/editor/document";

type FrameSize = { width: number; height: number };
type PreviewState = { frame: number; fps: number; playing: boolean };
type FrameSyncRef = { current: ((frame: number) => void) | null };

export function EditorHyperframesOverlayPreview({ projectId, overlays, layerOrder, frameSize, fps, currentFrame, playing, frameSyncRef, draftPreview = false }: {
  projectId: string;
  overlays: EditorOverlay[];
  layerOrder: Map<string, number>;
  frameSize: FrameSize;
  fps: number;
  currentFrame: number;
  playing: boolean;
  frameSyncRef: FrameSyncRef;
  draftPreview?: boolean;
}) {
  const iframe = useRef<HTMLIFrameElement>(null);
  const latest = useRef<PreviewState>({ frame: currentFrame, fps, playing });
  const [srcDoc, setSrcDoc] = useState("");
  const [previewError, setPreviewError] = useState("");
  const hyperframesOverlays = useMemo(() => overlays.filter((overlay) => overlay.hyperframes?.template === "kinetic-title"), [overlays]);
  const backgroundOverlays = useMemo(() => overlays.filter((overlay) => ["gradient-mesh", "dot-grid", "noise-waves", "solid-colour"].includes(overlay.elementId)), [overlays]);
  const hyperframesLayerOrder = Math.max(0, ...hyperframesOverlays.map((overlay) => layerOrder.get(overlay.id) ?? 0));
  const previewDurationInFrames = Math.max(1, ...hyperframesOverlays.map((overlay) => overlay.startFrame + overlay.durationInFrames), ...backgroundOverlays.map((overlay) => overlay.startFrame + overlay.durationInFrames));
  const payload = useMemo(() => JSON.stringify({
    frame: { ...frameSize, fps },
    durationInFrames: previewDurationInFrames,
    backgrounds: backgroundOverlays.map((overlay) => ({
      elementId: overlay.elementId,
      layerOrder: layerOrder.get(overlay.id) ?? 0,
      startFrame: overlay.startFrame,
      durationInFrames: overlay.durationInFrames,
      backgroundColor: overlay.backgroundColor,
      accentColor: overlay.accentColor,
    })),
    overlays: hyperframesOverlays.map((overlay) => ({
      id: overlay.id,
      template: overlay.hyperframes!.template,
      layerOrder: layerOrder.get(overlay.id) ?? 0,
      text: overlay.text,
      startFrame: overlay.startFrame,
      durationInFrames: overlay.durationInFrames,
      fontSize: overlay.fontSize,
      fontWeight: overlay.fontWeight,
      color: overlay.color,
      accentColor: overlay.accentColor,
      align: overlay.align,
      position: overlay.position ?? { x: 50, y: 50 },
    })),
  }), [frameSize.height, frameSize.width, fps, previewDurationInFrames, backgroundOverlays, hyperframesOverlays, layerOrder]);

  useEffect(() => {
    latest.current = { ...latest.current, fps, playing };
  }, [fps, playing]);

  useEffect(() => {
    const handlePreviewMessage = (event: MessageEvent) => {
      if (event.source !== iframe.current?.contentWindow) return;
      const message = event.data as { source?: unknown; type?: unknown; message?: unknown } | null;
      if (message?.source !== "aivid-editor-hyperframes-preview" || message.type !== "error") return;
      const detail = typeof message.message === "string" ? message.message.slice(0, 300) : "The animation runtime failed.";
      setPreviewError((current) => current === detail ? current : detail);
    };
    window.addEventListener("message", handlePreviewMessage);
    return () => window.removeEventListener("message", handlePreviewMessage);
  }, []);

  useEffect(() => {
    if (!hyperframesOverlays.length) {
      setSrcDoc((current) => current ? "" : current);
      setPreviewError((current) => current ? "" : current);
      return;
    }
    const controller = new AbortController();
    setPreviewError("");
    setSrcDoc((current) => current ? "" : current);
    void fetch(`/api/editor/projects/${projectId}/hyperframes-preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: payload,
      signal: controller.signal,
    }).then(async (response) => {
      if (!response.ok) throw new Error(await response.text() || "HyperFrames preview could not be prepared.");
      const nextSrcDoc = await response.text();
      if (!controller.signal.aborted) setSrcDoc((current) => current === nextSrcDoc ? current : nextSrcDoc);
    }).catch((error: unknown) => {
      if (controller.signal.aborted) return;
      const message = error instanceof Error ? error.message : "HyperFrames preview could not be prepared.";
      setPreviewError((current) => current === message ? current : message);
    });
    return () => controller.abort();
  }, [hyperframesOverlays.length, payload, projectId]);

  const postToPreview = useCallback((type: "play" | "pause" | "sync") => {
    iframe.current?.contentWindow?.postMessage({
      source: "aivid-editor-hyperframes-host",
      type,
      time: latest.current.frame / Math.max(1, latest.current.fps),
    }, "*");
  }, []);

  useEffect(() => {
    frameSyncRef.current = (frame) => {
      latest.current = { ...latest.current, frame };
      iframe.current?.contentWindow?.postMessage({
        source: "aivid-editor-hyperframes-host",
        type: "sync",
        time: frame / Math.max(1, latest.current.fps),
      }, "*");
    };
    return () => { frameSyncRef.current = null; };
  }, [frameSyncRef]);

  useEffect(() => {
    if (latest.current.playing) return;
    latest.current = { ...latest.current, frame: currentFrame };
    postToPreview("sync");
  }, [currentFrame, fps, postToPreview]);

  useEffect(() => {
    postToPreview(playing ? "play" : "pause");
  }, [playing, postToPreview]);

  if (!hyperframesOverlays.length) return null;
  return <>
    {draftPreview && <div role="status" style={{ position: "absolute", zIndex: 6, top: 12, left: 12, padding: "6px 9px", border: "1px solid #b77aff66", borderRadius: 999, color: "#ead8ff", background: "#21132ee8", font: "600 11px/1 system-ui, sans-serif", pointerEvents: "none" }}>MCP draft preview · not saved</div>}
    {srcDoc && <iframe
      ref={iframe}
      title="HyperFrames motion-graphics preview"
      srcDoc={srcDoc}
      sandbox="allow-scripts"
      aria-hidden="true"
      tabIndex={-1}
      referrerPolicy="no-referrer"
      onLoad={() => {
        postToPreview(latest.current.playing ? "play" : "pause");
        postToPreview("sync");
      }}
      style={{ position: "absolute", inset: 0, zIndex: 2 + hyperframesLayerOrder, width: "100%", height: "100%", border: 0, background: "transparent", pointerEvents: "none" }}
    />}
    {previewError && <div role="status" style={{ position: "absolute", zIndex: 20, left: 12, bottom: 12, maxWidth: "min(80%, 440px)", padding: "7px 10px", border: "1px solid #8a3e30", borderRadius: 8, color: "#ffd2c1", background: "#251310", font: "12px/1.4 system-ui, sans-serif" }}>
      HyperFrames preview: {previewError}
    </div>}
  </>;
}
