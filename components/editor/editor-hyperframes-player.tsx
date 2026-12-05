"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { editorFrameToSeconds, editorSecondsToFrame, type EditorDocument } from "@/lib/editor/document";
import { editorAnimationPreviewAdapters } from "@/lib/editor/animation-preview-adapters";

export type EditorHyperframesController = {
  play: () => void;
  pause: () => void;
  seekTo: (frame: number) => void;
  isPlaying: () => boolean;
};

type HyperframesElement = HTMLElement & {
  play: () => void;
  pause: () => void;
  seek: (seconds: number, options?: { keepPlaying?: boolean }) => void;
  currentTime: number;
  paused: boolean;
  playbackRate: number;
  duration: number;
  ready: boolean;
};

export const EditorHyperframesPlayer = forwardRef<EditorHyperframesController, {
  projectId: string;
  document: EditorDocument;
  onFrame: (frame: number) => void;
  onPlayingChange: (playing: boolean) => void;
  onError: (error: string) => void;
  overlayIds?: string[];
  includeMedia?: boolean;
  transparentBackground?: boolean;
  clockMaster?: boolean;
  syncFrame?: number;
  showStatus?: boolean;
}>(function EditorHyperframesPlayer({ projectId, document, onFrame, onPlayingChange, onError, overlayIds, includeMedia = true, transparentBackground = false, clockMaster = true, syncFrame = 0, showStatus = true }, forwardedRef) {
  const mount = useRef<HTMLDivElement>(null);
  const player = useRef<HyperframesElement | null>(null);
  const clock = useRef({ time: 0, updatedAt: 0, playing: false, lastFrame: -1 });
  const [html, setHtml] = useState("");
  const [requestError, setRequestError] = useState("");
  const [playerReady, setPlayerReady] = useState(false);
  const latest = useRef({ fps: document.frame.fps, onFrame, onPlayingChange, onError, clockMaster, syncFrame });
  latest.current = { fps: document.frame.fps, onFrame, onPlayingChange, onError, clockMaster, syncFrame };

  useEffect(() => {
    let active = true;
    void import("@hyperframes/player").then(() => {
      if (active) setPlayerReady(true);
    }).catch((error: unknown) => {
      if (!active) return;
      const message = error instanceof Error ? error.message : "HyperFrames player could not be loaded.";
      setRequestError(message);
      latest.current.onError(message);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!clockMaster && (!includeMedia || !document.clips.length) && (!overlayIds || overlayIds.length === 0)) {
      setHtml("");
      if (clockMaster) latest.current.onPlayingChange(false);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setHtml("");
      if (clockMaster) latest.current.onPlayingChange(false);
      setRequestError("");
      const previewDocument = {
        ...document,
        assets: document.assets.map((asset) => {
          const clean = { ...asset };
          delete clean.thumbnailDataUrl;
          return clean;
        }),
      };
      void fetch(`/api/editor/projects/${projectId}/hyperframes-composition`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ document: previewDocument, overlayIds, includeMedia, transparentBackground }),
        signal: controller.signal,
      }).then(async (response) => {
        if (!response.ok) throw new Error((await response.json().catch(() => null))?.error || "HyperFrames preview could not be prepared.");
        const source = await response.text();
        if (!controller.signal.aborted) setHtml((current) => current === source ? current : source);
      }).catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const message = error instanceof Error ? error.message : "HyperFrames preview could not be prepared.";
        setRequestError(message);
        latest.current.onError(message);
      });
    }, 180);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [clockMaster, document, includeMedia, overlayIds, projectId, transparentBackground]);

  useEffect(() => {
    const host = mount.current;
    if (!host) return;
    if (!html) {
      player.current?.remove();
      player.current = null;
      if (clockMaster) latest.current.onPlayingChange(false);
      return;
    }
    if (!playerReady) return;
    const element = globalThis.document.createElement("hyperframes-player") as HyperframesElement;
    clock.current = { time: 0, updatedAt: performance.now(), playing: false, lastFrame: -1 };
    element.setAttribute("sandbox-origin", "opaque");
    element.setAttribute("srcdoc", html);
    element.setAttribute("disable-fullscreen", "");
    element.setAttribute("assets-loading-ui", "none");
    element.style.cssText = `display:block;width:100%;height:100%;background:${transparentBackground ? "transparent" : "#08090c"}`;
    const publishFrame = (time: number) => {
      if (!latest.current.clockMaster) return;
      const frame = editorSecondsToFrame(time, latest.current.fps);
      if (clock.current.lastFrame === frame) return;
      clock.current.lastFrame = frame;
      latest.current.onFrame(frame);
    };
    const anchorClock = (time: number, playing: boolean) => {
      clock.current = { time, updatedAt: performance.now(), playing, lastFrame: clock.current.lastFrame };
      publishFrame(time);
    };
    const onTime = (event: Event) => {
      const detail = (event as CustomEvent<{ currentTime?: number; time?: number }>).detail;
      const time = typeof detail?.currentTime === "number" ? detail.currentTime : typeof detail?.time === "number" ? detail.time : element.currentTime;
      anchorClock(time, latest.current.clockMaster && !element.paused);
    };
    const onPlay = () => {
      if (!latest.current.clockMaster) return;
      anchorClock(element.currentTime, true);
      latest.current.onPlayingChange(true);
    };
    const onPause = () => {
      if (!latest.current.clockMaster) return;
      anchorClock(element.currentTime, false);
      latest.current.onPlayingChange(false);
    };
    const onEnded = () => {
      if (latest.current.clockMaster) {
        latest.current.onPlayingChange(false);
        editorAnimationPreviewAdapters.hyperframes.seekToFrame(element, 0, latest.current.fps);
        anchorClock(0, false);
      }
    };
    let initialSeekApplied = false;
    const onReady = () => {
      if (initialSeekApplied) return;
      initialSeekApplied = true;
      const requestedFrame = Math.max(0, Math.floor(latest.current.syncFrame));
      const durationInFrames = Number.isFinite(element.duration) && element.duration > 0
        ? Math.max(1, Math.ceil(element.duration * latest.current.fps))
        : requestedFrame + 1;
      const frame = Math.min(requestedFrame, durationInFrames - 1);
      const time = editorFrameToSeconds(frame, latest.current.fps);
      editorAnimationPreviewAdapters.hyperframes.seekToFrame(element, frame, latest.current.fps);
      if (latest.current.clockMaster) {
        anchorClock(time, false);
        latest.current.onPlayingChange(false);
      }
    };
    const onPlayerError = (event: Event) => latest.current.onError((event as CustomEvent<{ message?: string }>).detail?.message || "HyperFrames preview could not be loaded.");
    let animationFrame = 0;
    const tick = () => {
      const state = clock.current;
      if (latest.current.clockMaster && state.playing) {
        const elapsed = Math.max(0, (performance.now() - state.updatedAt) / 1000);
        const duration = Number.isFinite(element.duration) && element.duration > 0 ? element.duration : Number.POSITIVE_INFINITY;
        publishFrame(Math.min(duration, Math.max(0, state.time + elapsed * Math.max(0, element.playbackRate || 1))));
      }
      animationFrame = requestAnimationFrame(tick);
    };
    if (clockMaster) animationFrame = requestAnimationFrame(tick);
    element.addEventListener("timeupdate", onTime);
    element.addEventListener("play", onPlay);
    element.addEventListener("pause", onPause);
    element.addEventListener("ended", onEnded);
    element.addEventListener("ready", onReady);
    element.addEventListener("error", onPlayerError);
    host.replaceChildren(element);
    player.current = element;
    if (element.ready) onReady();
    return () => {
      if (animationFrame) cancelAnimationFrame(animationFrame);
      element.removeEventListener("timeupdate", onTime);
      element.removeEventListener("play", onPlay);
      element.removeEventListener("pause", onPause);
      element.removeEventListener("ended", onEnded);
      element.removeEventListener("ready", onReady);
      element.removeEventListener("error", onPlayerError);
      element.remove();
      if (player.current === element) player.current = null;
    };
  }, [clockMaster, html, playerReady, transparentBackground]);

  useEffect(() => {
    if (clockMaster || !player.current) return;
    const follower = player.current;
    const syncToPlayhead = () => {
      editorAnimationPreviewAdapters.hyperframes.pause(follower);
      editorAnimationPreviewAdapters.hyperframes.seekToFrame(follower, latest.current.syncFrame, latest.current.fps);
    };
    if (follower.ready) syncToPlayhead();
    else follower.addEventListener("ready", syncToPlayhead, { once: true });
    return () => follower.removeEventListener("ready", syncToPlayhead);
  }, [clockMaster, document.frame.fps, html, syncFrame]);

  useImperativeHandle(forwardedRef, () => ({
    play: () => { if (player.current) editorAnimationPreviewAdapters.hyperframes.play(player.current); },
    pause: () => { if (player.current) editorAnimationPreviewAdapters.hyperframes.pause(player.current); },
    seekTo: (frame) => {
      const time = editorFrameToSeconds(frame, latest.current.fps);
      if (player.current) editorAnimationPreviewAdapters.hyperframes.seekToFrame(player.current, frame, latest.current.fps);
      if (latest.current.clockMaster) {
        clock.current = { time, updatedAt: performance.now(), playing: Boolean(player.current && editorAnimationPreviewAdapters.hyperframes.isPlaying(player.current)), lastFrame: -1 };
        latest.current.onFrame(editorSecondsToFrame(time, latest.current.fps));
      }
    },
    isPlaying: () => Boolean(player.current && editorAnimationPreviewAdapters.hyperframes.isPlaying(player.current)),
  }), []);

  return <div ref={mount} className="editor-hyperframes-player" aria-label="HyperFrames editor preview" style={{ background: transparentBackground ? "transparent" : "#08090c" }}>
    {showStatus && !html && !requestError && <div className="editor-preview-buffering" role="status">Preparing HyperFrames preview…</div>}
    {showStatus && requestError && <div className="editor-playback-error" role="alert">HyperFrames preview: {requestError}</div>}
  </div>;
});
