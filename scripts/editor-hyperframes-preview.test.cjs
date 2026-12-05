const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const { z } = require("zod");
const { lintHyperframeHtml } = require("@hyperframes/core/lint");

const compositionSource = fs.readFileSync(path.join(__dirname, "../lib/hyperframes/composition.ts"), "utf8")
  .replace(/^import .*;\r?\n/gm, "");
const compositionCompiled = ts.transpileModule(compositionSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const compositionLoaded = { exports: {} };
new Function("exports", "lintHyperframeHtml", "getHyperframeRuntimeScript", "readFile", "join", compositionCompiled)(
  compositionLoaded.exports,
  lintHyperframeHtml,
  () => "window.__hyperframeRuntimeBootstrapped=true;",
  fs.promises.readFile,
  path.join,
);
const { embedHyperframesGsap, hyperframesContentSecurityPolicy, validateHyperframesHtml } = compositionLoaded.exports;

const source = fs.readFileSync(path.join(__dirname, "../lib/hyperframes/editor-overlay-preview.ts"), "utf8")
  .replace(/^import .*;\r?\n/gm, "");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const loaded = { exports: {} };
new Function("exports", "z", "embedHyperframesGsap", "validateHyperframesHtml", compiled)(
  loaded.exports,
  z,
  embedHyperframesGsap,
  validateHyperframesHtml,
);

const { createEditorHyperframesPreview, editorHyperframesPreviewSchema } = loaded.exports;
const editorDocumentSource = fs.readFileSync(path.join(__dirname, "../lib/editor/document.ts"), "utf8");
const editorDocumentCompiled = ts.transpileModule(editorDocumentSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const editorDocumentLoaded = { exports: {} };
new Function("exports", editorDocumentCompiled)(editorDocumentLoaded.exports);
const { getEditorOverlayLanes } = editorDocumentLoaded.exports;
const sample = {
  frame: { width: 1920, height: 1080, fps: 30 },
  durationInFrames: 90,
  backgrounds: [{ elementId: "gradient-mesh", layerOrder: 0, startFrame: 0, durationInFrames: 90, backgroundColor: "#31145f", accentColor: "#8b5cf6" }],
  overlays: [{
    id: "title_1",
    template: "kinetic-title",
    layerOrder: 1,
    text: "Hello <world>",
    startFrame: 15,
    durationInFrames: 60,
    fontSize: 96,
    fontWeight: 800,
    color: "#ffffff",
    accentColor: "#ccff00",
    align: "center",
    position: { x: 50, y: 50 },
  }],
};

describe("editor HyperFrames overlay preview", () => {
  test("embeds GSAP and the official HyperFrames runtime locally in a document head", async () => {
    const html = await embedHyperframesGsap('<!doctype html><html><body><div id="root"></div></body></html>');
    assert.match(html, /<html><head><meta http-equiv="Content-Security-Policy"[^>]*><script data-aivid-gsap>/);
    assert.match(html, /<script data-aivid-hyperframes-runtime>/);
    assert.match(html, /connect-src &#39;none&#39;|connect-src 'none'/);
    assert.doesNotMatch(html, /<script\b[^>]*\bsrc=/i);
  });

  test("limits composition media requests to explicitly trusted origins", () => {
    const policy = hyperframesContentSecurityPolicy([
      "https://private-media.s3.us-east-1.amazonaws.com/editor/video.mp4?signature=secret",
      "media/00000000-0000-4000-8000-000000000001.mp4",
    ]);
    assert.match(policy, /connect-src 'none'/);
    assert.match(policy, /media-src data: blob: https:\/\/private-media\.s3\.us-east-1\.amazonaws\.com 'self'/);
    assert.doesNotMatch(policy, /img-src https:/);
    assert.doesNotMatch(policy, /media-src https:/);
  });

  test("keeps background effects on the upper, behind-content timeline lane", () => {
    const lanes = getEditorOverlayLanes([
      { id: "a-title", elementId: "hyperframes-kinetic-title", kind: "element", startFrame: 0, durationInFrames: 60 },
      { id: "z-background", elementId: "gradient-mesh", kind: "element", startFrame: 0, durationInFrames: 90 },
    ]);
    assert.equal(lanes[0].items[0].id, "z-background");
    assert.equal(lanes[1].items[0].id, "a-title");
  });

  test("accepts only the declared kinetic-title schema and bounded composition sizes", () => {
    assert.equal(editorHyperframesPreviewSchema.safeParse(sample).success, true);
    assert.equal(editorHyperframesPreviewSchema.safeParse({ ...sample, overlays: [{ ...sample.overlays[0], template: "arbitrary-html" }] }).success, false);
    assert.equal(editorHyperframesPreviewSchema.safeParse({ ...sample, frame: { ...sample.frame, width: 800 } }).success, false);
    assert.equal(editorHyperframesPreviewSchema.safeParse({ ...sample, overlays: [{ ...sample.overlays[0], position: { x: 101, y: 50 } }] }).success, false);
    assert.equal(editorHyperframesPreviewSchema.safeParse({ ...sample, backgrounds: [{ ...sample.backgrounds[0], layerOrder: 1 }] }).success, false);
  });

  test("generates deterministic timed HyperFrames HTML and escapes title text", async () => {
    const first = await createEditorHyperframesPreview(sample);
    const second = await createEditorHyperframesPreview(sample);
    assert.equal(first, second);
    assert.match(first, /data-composition-id="main"/);
    assert.match(first, /data-fps="30"/);
    assert.match(first, /data-start="0\.5" data-duration="2" data-track-index="1"/);
    assert.match(first, /id="editor-title-0"[^>]*data-start="0\.5" data-duration="2" data-track-index="1" style="z-index:2;/);
    assert.match(first, /Hello &lt;world&gt;/);
    assert.doesNotMatch(first, /<span[^>]*>Hello <world>/);
    assert.match(first, /<div class="clip"[^>]*><span class="title-motion">/);
    assert.doesNotMatch(first, /class="clip"[^>]*><div/);
    assert.match(first, /data-aivid-gsap/);
    assert.match(first, /data-aivid-hyperframes-runtime/);
    assert.match(first, /__hyperframeRuntimeBootstrapped=true/);
    assert.match(first, /data-editor-hyperframes-runtime/);
    assert.match(first, /class="clip background-layer"[^>]*data-start="0" data-duration="3" data-track-index="0" style="z-index:1;/);
    assert.match(first, /const end=start\+\(Number\(element\.dataset\.duration\)\|\|0\)/);
    assert.doesNotMatch(first, /element\.dataset\.end/);
    assert.doesNotMatch(first, /data-end=/);
  });

  test("play, pause, and sync messages keep the GSAP timeline aligned to editor time", async () => {
    const html = await createEditorHyperframesPreview(sample);
    const script = html.match(/<script\b[^>]*data-editor-hyperframes-runtime[^>]*>([\s\S]*?)<\/script>/i)?.[1];
    assert.ok(script, "preview runtime script should be present");

    const operations = [];
    const animationCalls = [];
    let paused = true;
    const timeline = {
      to(...args) { animationCalls.push(["to", args[2]]); return this; },
      fromTo(...args) { animationCalls.push(["fromTo", args[3]]); return this; },
      set(...args) { animationCalls.push(["set", args[2]]); return this; },
      play(time) { paused = false; operations.push(["play", time]); return this; },
      pause(time) { paused = true; operations.push(["pause", time]); return this; },
      time(time, suppressEvents) { operations.push(["time", time, suppressEvents]); return this; },
      paused() { return paused; },
    };
    const listeners = new Map();
    const parentMessages = [];
    const parent = { postMessage: (message) => parentMessages.push(message) };
    const element = {
      dataset: { start: "0.5", duration: "2" },
      querySelector: () => ({}),
    };
    const context = {
      document: {
        getElementById: () => ({ dataset: { duration: "3", fps: "30" } }),
        querySelectorAll: (selector) => selector === "[data-editor-overlay]" ? [element] : [],
      },
      window: {
        gsap: { timeline: () => timeline },
        addEventListener: (type, listener) => listeners.set(type, listener),
        __timelines: {},
      },
      parent,
    };

    vm.runInNewContext(script, context);
    assert.deepEqual(animationCalls, [
      ["to", 0],
      ["fromTo", 0.5],
      ["fromTo", 0.66],
      ["to", 1.7266666666666666],
      ["set", 2.5],
    ]);
    const receive = (type, time) => listeners.get("message")({
      source: parent,
      data: { source: "aivid-editor-hyperframes-host", type, time },
    });
    receive("play", 1);
    receive("sync", 1.25);
    receive("pause", 1.5);
    receive("sync", 2);

    assert.deepEqual(operations.map(([type, time]) => [type, time]), [
      ["pause", 0],
      ["play", 1],
      ["time", 1.25],
      ["pause", 1.5],
      ["pause", 2],
    ]);
    assert.equal(parentMessages.at(-1).type, "ready");
  });

  test("reports a missing local GSAP runtime to the editor host", async () => {
    const html = await createEditorHyperframesPreview(sample);
    const script = html.match(/<script\b[^>]*data-editor-hyperframes-runtime[^>]*>([\s\S]*?)<\/script>/i)?.[1];
    assert.ok(script, "preview runtime script should be present");
    const messages = [];
    vm.runInNewContext(script, {
      document: { getElementById: () => ({ dataset: { duration: "3", fps: "30" } }) },
      window: { addEventListener() {} },
      parent: { postMessage: (message) => messages.push(message) },
    });
    assert.deepEqual(JSON.parse(JSON.stringify(messages)), [{
      source: "aivid-editor-hyperframes-preview",
      type: "error",
      time: 0,
      message: "The local GSAP animation runtime did not load.",
    }]);
  });
});
