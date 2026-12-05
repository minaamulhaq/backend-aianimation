"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { getEditorDurationInFrames, type EditorAsset, type EditorDocument } from "@/lib/editor/document";
import { editorAnimationPreviewAdapters } from "@/lib/editor/animation-preview-adapters";
import { EditorAgentFrame } from "@/remotion/src/editor-agent-frame";

type PreviewAsset = EditorAsset & { previewUrl: string };
type PlayerComponent = typeof import("@remotion/player")["Player"];

export function EditorRemotionLanePreview({
  document,
  assets,
  overlayIds,
  currentFrame,
}: {
  document: EditorDocument;
  assets: PreviewAsset[];
  overlayIds: string[];
  currentFrame: number;
}) {
  const [Player, setPlayer] = useState<PlayerComponent | null>(null);
  const playerRef = useRef<import("@remotion/player").PlayerRef>(null);
  const media = useMemo(() => assets.map((asset) => ({ id: asset.id, url: asset.previewUrl })), [assets]);
  const durationInFrames = getEditorDurationInFrames(document);

  useEffect(() => {
    let active = true;
    void import("@remotion/player").then((module) => {
      if (active) setPlayer(() => module.Player);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!playerRef.current) return;
    editorAnimationPreviewAdapters.remotion.seekToFrame(
      playerRef.current,
      Math.max(0, Math.min(currentFrame, durationInFrames - 1)),
    );
  }, [currentFrame, document.frame.fps, durationInFrames]);

  if (!Player || overlayIds.length === 0) return null;
  return <div className="editor-remotion-lane-preview" aria-hidden="true" style={{ position: "absolute", inset: 0, pointerEvents: "none" }}>
    <Player
      ref={playerRef}
      component={EditorAgentFrame}
      inputProps={{ document, media, frameCount: durationInFrames, overlayIds, includeMedia: false, transparentBackground: true }}
      durationInFrames={durationInFrames}
      compositionWidth={document.frame.width}
      compositionHeight={document.frame.height}
      fps={document.frame.fps}
      initialFrame={Math.max(0, Math.min(currentFrame, durationInFrames - 1))}
      autoPlay={false}
      controls={false}
      clickToPlay={false}
      loop={false}
      style={{ position: "absolute", inset: 0, width: "100%", height: "100%", background: "transparent", pointerEvents: "none" }}
    />
  </div>;
}
