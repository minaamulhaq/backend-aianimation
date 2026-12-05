const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const ts = require("typescript");

const source = fs.readFileSync(path.join(__dirname, "../lib/editor/animation-cache.ts"), "utf8")
  .replace(/^import .*;\r?\n/gm, "");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const loaded = { exports: {} };
new Function("exports", "createHash", compiled)(loaded.exports, createHash);
const { getEditorAnimationCacheKey } = loaded.exports;

const overlay = {
  id: "overlay-1",
  elementId: "custom:motion",
  kind: "element",
  category: "Motion Graphics",
  name: "Motion",
  text: "",
  subtitle: "",
  startFrame: 0,
  durationInFrames: 90,
  fontFamily: "Inter",
  fontSize: 72,
  fontWeight: 700,
  color: "#ffffff",
  accentColor: "#ccff00",
  backgroundColor: "transparent",
  align: "center",
  placement: "center",
  captions: [],
  engine: "hyperframes",
  hyperframes: { template: "custom-code", markup: "<svg/>", css: "", animation: "", widthPercent: 100, heightPercent: 100 },
};
const document = {
  frame: { width: 1920, height: 1080, fps: 30 },
  assets: [],
  overlays: [overlay],
};
const lane = { engine: "hyperframes", items: [overlay] };
const cacheKey = (input = {}) => getEditorAnimationCacheKey({
  userId: "user_test-1",
  document,
  durationInFrames: 90,
  lane,
  rendererVersion: "renderer-v1",
  ...input,
});

describe("editor animation render cache key", () => {
  test("is stable when object properties are serialized in a different order", () => {
    const reorderedOverlay = Object.fromEntries(Object.entries(overlay).reverse());
    assert.equal(cacheKey({ lane: { engine: "hyperframes", items: [reorderedOverlay] } }), cacheKey());
  });

  test("changes for renderer, timing, engine, overlay, and referenced image asset changes", () => {
    const baseline = cacheKey();
    assert.notEqual(cacheKey({ rendererVersion: "renderer-v2" }), baseline);
    assert.notEqual(cacheKey({ durationInFrames: 91 }), baseline);
    assert.notEqual(cacheKey({ lane: { engine: "remotion", items: [overlay] } }), baseline);
    assert.notEqual(cacheKey({ lane: { engine: "hyperframes", items: [{ ...overlay, text: "Updated" }] } }), baseline);

    const imageOverlay = {
      ...overlay,
      params: { logo: "asset-logo" },
      paramsSchema: [{ key: "logo", label: "Logo", type: "image", default: "" }],
    };
    const imageDocument = {
      ...document,
      assets: [{ id: "asset-logo", name: "logo.png", key: "editor/user/project/logo.png", contentType: "image/png", size: 100, durationInFrames: 1, createdAt: "2026-12-01" }],
    };
    const imageKey = cacheKey({ document: imageDocument, lane: { engine: "hyperframes", items: [imageOverlay] } });
    const changedImageKey = cacheKey({ document: { ...imageDocument, assets: [{ ...imageDocument.assets[0], key: "editor/user/project/logo-v2.png" }] }, lane: { engine: "hyperframes", items: [imageOverlay] } });
    assert.notEqual(imageKey, changedImageKey);
    assert.throws(() => cacheKey({ document, lane: { engine: "hyperframes", items: [imageOverlay] } }), /image asset is missing/);
  });

  test("keeps cache entries scoped to the owning user", () => {
    assert.notEqual(cacheKey({ userId: "user_another" }), cacheKey());
    assert.throws(() => cacheKey({ userId: "../shared" }), /owner ID is invalid/);
    assert.match(cacheKey(), /^editor-animation-cache\/user_test-1\/[a-f0-9]{64}\.mov$/);
  });
});
