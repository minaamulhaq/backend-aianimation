import { editorFrameToSeconds } from "@/lib/editor/document";

export type EditorAnimationPreviewAdapter<Controller> = {
  engine: "remotion" | "hyperframes";
  seekToFrame: (controller: Controller, frame: number, fps: number) => void;
  play: (controller: Controller) => void;
  pause: (controller: Controller) => void;
  isPlaying: (controller: Controller) => boolean;
};

type RemotionPreviewController = {
  seekTo: (frame: number) => void;
  play: () => void;
  pause: () => void;
  isPlaying: () => boolean;
};
type HyperframesPreviewController = {
  seek: (seconds: number) => void;
  play: () => void;
  pause: () => void;
  paused: boolean;
};

function safeFrame(frame: number) {
  return Number.isFinite(frame) ? Math.max(0, Math.floor(frame)) : 0;
}

export const editorAnimationPreviewAdapters = {
  remotion: {
    engine: "remotion",
    seekToFrame(controller: RemotionPreviewController, frame: number) {
      controller.seekTo(safeFrame(frame));
    },
    play(controller: RemotionPreviewController) {
      controller.play();
    },
    pause(controller: RemotionPreviewController) {
      controller.pause();
    },
    isPlaying(controller: RemotionPreviewController) {
      return controller.isPlaying();
    },
  } satisfies EditorAnimationPreviewAdapter<RemotionPreviewController>,
  hyperframes: {
    engine: "hyperframes",
    seekToFrame(controller: HyperframesPreviewController, frame: number, fps: number) {
      controller.seek(editorFrameToSeconds(safeFrame(frame), fps));
    },
    play(controller: HyperframesPreviewController) {
      controller.play();
    },
    pause(controller: HyperframesPreviewController) {
      controller.pause();
    },
    isPlaying(controller: HyperframesPreviewController) {
      return !controller.paused;
    },
  } satisfies EditorAnimationPreviewAdapter<HyperframesPreviewController>,
};
