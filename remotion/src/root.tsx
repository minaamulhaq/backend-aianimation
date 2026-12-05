import React from "react";
import { Composition } from "remotion";
import ProjectMotionVideo from "./generated-project";
import { settings, theme } from "./export-settings";
import { EditorAgentFrame, type EditorAgentFrameProps } from "./editor-agent-frame";

const emptyEditorDocument: EditorAgentFrameProps["document"] = {
  version: 1, format: "16:9", frame: { width: 1920, height: 1080, fps: 30 }, tracks: [], assets: [], clips: [], overlays: [], sections: [],
};

export function Root() {
  return <>
    <Composition id="ProjectExport" component={ProjectMotionVideo} {...settings} defaultProps={{ theme }} />
    <Composition id="EditorAgentFrame" component={EditorAgentFrame} width={1920} height={1080} fps={30} durationInFrames={1800}
      defaultProps={{ document: emptyEditorDocument, media: [], frameCount: 1800 }}
      calculateMetadata={({ props }) => ({ width: props.document.frame.width, height: props.document.frame.height, fps: props.document.frame.fps, durationInFrames: props.frameCount })} />
  </>;
}
