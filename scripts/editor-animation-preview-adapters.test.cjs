const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const source = fs.readFileSync(path.join(__dirname, "../lib/editor/animation-preview-adapters.ts"), "utf8")
  .replace(/^import .*;\r?\n/gm, "");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const loaded = { exports: {} };
new Function("exports", "editorFrameToSeconds", compiled)(
  loaded.exports,
  (frame, fps) => Math.max(0, Number.isFinite(frame) ? frame : 0) / Math.max(1, Number.isFinite(fps) ? fps : 30),
);
const { editorAnimationPreviewAdapters } = loaded.exports;

describe("editor animation preview adapters", () => {
  test("seeks Remotion to safe integer timeline frames", () => {
    const calls = [];
    const player = { seekTo: (frame) => calls.push(frame) };
    editorAnimationPreviewAdapters.remotion.seekToFrame(player, 12.9, 30);
    editorAnimationPreviewAdapters.remotion.seekToFrame(player, Number.NaN, 30);
    assert.deepEqual(calls, [12, 0]);
  });

  test("maps HyperFrames seeks from the shared frame clock", () => {
    const calls = [];
    const player = { seek: (seconds) => calls.push(seconds) };
    editorAnimationPreviewAdapters.hyperframes.seekToFrame(player, 45, 30);
    editorAnimationPreviewAdapters.hyperframes.seekToFrame(player, -4, 30);
    assert.deepEqual(calls, [1.5, 0]);
  });

  test("routes playback controls through each engine adapter", () => {
    const remotionCalls = [];
    const remotion = {
      play: () => remotionCalls.push("play"),
      pause: () => remotionCalls.push("pause"),
      isPlaying: () => true,
    };
    editorAnimationPreviewAdapters.remotion.play(remotion);
    editorAnimationPreviewAdapters.remotion.pause(remotion);
    assert.equal(editorAnimationPreviewAdapters.remotion.isPlaying(remotion), true);
    assert.deepEqual(remotionCalls, ["play", "pause"]);

    const hyperframesCalls = [];
    const hyperframes = {
      paused: true,
      play() { this.paused = false; hyperframesCalls.push("play"); },
      pause() { this.paused = true; hyperframesCalls.push("pause"); },
    };
    editorAnimationPreviewAdapters.hyperframes.play(hyperframes);
    assert.equal(editorAnimationPreviewAdapters.hyperframes.isPlaying(hyperframes), true);
    editorAnimationPreviewAdapters.hyperframes.pause(hyperframes);
    assert.equal(editorAnimationPreviewAdapters.hyperframes.isPlaying(hyperframes), false);
    assert.deepEqual(hyperframesCalls, ["play", "pause"]);
  });
});
