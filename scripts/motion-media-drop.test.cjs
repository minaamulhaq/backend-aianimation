const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

const sourcePath = path.join(__dirname, "..", "lib", "editor", "media-drop.ts");
const source = fs.readFileSync(sourcePath, "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const mediaDrop = {};
new Function("exports", compiled)(mediaDrop);

const video = {
  id: "media-video-1", kind: "video", name: "source.mp4", url: "https://cdn.example.com/source.mp4",
  thumbnailUrl: "https://cdn.example.com/source.jpg", width: 1280, height: 720, durationSec: 30,
};
const audio = { ...video, id: "media-audio-1", kind: "audio", name: "music.wav", url: "https://cdn.example.com/music.wav" };

test("application/x-motion-media payload drops a video onto the requested timeline frame", () => {
  const drop = mediaDrop.resolveMotionMediaDrop(JSON.stringify(video), [{ id: video.id, contentType: "video/mp4" }], { id: "video-2", kind: "video" }, 147);
  assert.deepEqual(drop, { assetId: video.id, trackId: "video-2", startFrame: 147, kind: "video" });
});

test("audio payload targets an audio lane and auto-selects an audio track from a video lane", () => {
  const assets = [{ id: audio.id, contentType: "audio/wav" }];
  assert.deepEqual(mediaDrop.resolveMotionMediaDrop(JSON.stringify(audio), assets, { id: "audio-3", kind: "audio" }, 60), { assetId: audio.id, trackId: "audio-3", startFrame: 60, kind: "audio" });
  assert.deepEqual(mediaDrop.resolveMotionMediaDrop(JSON.stringify(audio), assets, { id: "video-1", kind: "video" }, 90), { assetId: audio.id, startFrame: 90, kind: "audio" });
});

test("rejects malformed, mismatched, and unowned media payloads", () => {
  assert.equal(mediaDrop.resolveMotionMediaDrop("[]", [], { id: "video-1", kind: "video" }, 0), null);
  assert.equal(mediaDrop.resolveMotionMediaDrop(JSON.stringify(video), [], { id: "video-1", kind: "video" }, 0), null);
  assert.equal(mediaDrop.resolveMotionMediaDrop(JSON.stringify(video), [{ id: video.id, contentType: "audio/wav" }], { id: "video-1", kind: "video" }, 0), null);
});
