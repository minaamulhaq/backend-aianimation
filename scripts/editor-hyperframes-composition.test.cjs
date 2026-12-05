const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const { parse } = require("acorn");
const { parseHTML } = require("linkedom");
const selectorParser = require("postcss-selector-parser");

const source = fs.readFileSync(path.join(__dirname, "../lib/hyperframes/editor-composition.ts"), "utf8")
  .replace(/^import .*;\r?\n/gm, "");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const documentSource = fs.readFileSync(path.join(__dirname, "../lib/editor/document.ts"), "utf8");
const documentCompiled = ts.transpileModule(documentSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const documentLoaded = { exports: {} };
new Function("exports", documentCompiled)(documentLoaded.exports);
const { editorFrameToSeconds, editorSecondsToFrame, getEditorAnimationRenderGroups, getEditorClipColorFilter, getEditorClipPresentation, getEditorDurationInFrames, getEditorOverlayEngine, getEditorOverlayLanes } = documentLoaded.exports;
const customAnimationSource = fs.readFileSync(path.join(__dirname, "../lib/hyperframes/custom-animation.ts"), "utf8")
  .replace(/^import .*;\r?\n/gm, "");
const customAnimationCompiled = ts.transpileModule(customAnimationSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const customAnimationLoaded = { exports: {} };
new Function("exports", "check", "parseHTML", "selectorParser", customAnimationCompiled)(customAnimationLoaded.exports, (code) => parse(code, { ecmaVersion: "latest" }), parseHTML, selectorParser);
const { namespaceHyperframesMarkup, scopeHyperframesCss, validateHyperframesAnimation } = customAnimationLoaded.exports;
const loaded = { exports: {} };
new Function("exports", "editorAssetKind", "getEditorOverlayOrder", "embedHyperframesGsap", "validateHyperframesHtml", "scopeHyperframesCss", "validateHyperframesAnimation", compiled)(
  loaded.exports,
  (asset) => asset.contentType.startsWith("audio/") ? "audio" : asset.contentType.startsWith("image/") ? "image" : "video",
  documentLoaded.exports.getEditorOverlayOrder,
  async (html) => html,
  async () => [],
  (css) => css,
  () => {},
);

const { createEditorHyperframesComposition } = loaded.exports;
const document = {
  frame: { width: 1920, height: 1080, fps: 30 },
  tracks: [{ id: "video-track", name: "Video 1", kind: "video" }],
  assets: [{ id: "00000000-0000-4000-8000-000000000001", name: "source.mp4", key: "media/source.mp4", contentType: "video/mp4", size: 10, durationInFrames: 90, createdAt: "" }],
  clips: [{ id: "clip-1", assetId: "00000000-0000-4000-8000-000000000001", trackId: "video-track", startFrame: 0, trimStartFrame: 0, durationInFrames: 90 }],
  overlays: [{
    id: "title-1", elementId: "hyperframes-kinetic-title", kind: "element", category: "Motion Graphics", name: "Kinetic Title", text: "A clear title", subtitle: "", startFrame: 15, durationInFrames: 60,
    fontFamily: "Inter", fontSize: 96, fontWeight: 800, color: "#ffffff", accentColor: "#ccff00", backgroundColor: "transparent", align: "center", placement: "center", captions: [], position: { x: 50, y: 50 }, hyperframes: { template: "kinetic-title" },
  }],
};

describe("editor HyperFrames composition timing and motion", () => {
  test("uses one frame-clock conversion and duration across renderers", () => {
    assert.equal(editorFrameToSeconds(45, 30), 1.5);
    assert.equal(editorSecondsToFrame(1.5, 30), 45);
    assert.equal(editorSecondsToFrame(-2, 30), 0);
    assert.equal(editorSecondsToFrame(Number.NaN, 30), 0);
    assert.equal(getEditorDurationInFrames({ clips: [{ startFrame: 0, durationInFrames: 45 }], overlays: [{ startFrame: 90, durationInFrames: 30 }] }), 120);
    assert.equal(getEditorDurationInFrames({ clips: [], overlays: [] }), 1);
    assert.equal(getEditorOverlayEngine({}), "remotion", "legacy overlays without an engine retain the Remotion renderer");
    assert.equal(getEditorOverlayEngine({ engine: "hyperframes" }), "hyperframes");
  });

  test("shares clip fit, transforms, and radius across preview and export renderers", () => {
    const clip = {
      fit: "contain",
      radius: -8,
      transform: { x: 12, y: 7, width: 66, height: 80, scale: 1.2, rotation: -4, opacity: 0.75 },
    };
    assert.deepEqual(getEditorClipPresentation(clip), {
      transform: clip.transform,
      fit: "contain",
      radius: 0,
    });
    assert.equal(getEditorClipPresentation({}).fit, "cover");
  });

  test("uses the same clip color grade for HyperFrames preview and Remotion rendering", async () => {
    const gradedClip = { ...document.clips[0], colorGrade: { brightness: 1.2, contrast: 0.9, saturation: 1.4 } };
    const gradedDocument = { ...document, clips: [gradedClip] };
    const html = await createEditorHyperframesComposition({
      document: gradedDocument,
      mediaSources: { [document.assets[0].id]: "media/00000000-0000-4000-8000-000000000001.mp4" },
    });
    assert.equal(getEditorClipColorFilter(gradedClip), "brightness(1.2) contrast(0.9) saturate(1.4)");
    assert.match(html, /filter:brightness\(1\.2\) contrast\(0\.9\) saturate\(1\.4\)/);
    assert.equal(getEditorClipColorFilter({ colorGrade: { brightness: 1, contrast: 1, saturation: 1 } }), "none");
  });

  test("accepts the SVG and GSAP source pattern documented for MCP", () => {
    assert.doesNotThrow(() => validateHyperframesAnimation({
      markup: "<svg viewBox='0 0 100 100'><circle class='ring' cx='50' cy='50' r='38' fill='none' stroke='#ccff00'/><text class='headline' x='50' y='56' text-anchor='middle' fill='#ffffff'>TITLE</text></svg>",
      css: ".headline{font-size:10px;font-weight:700}",
      animation: "tl.fromTo(root.querySelector('.ring'),{opacity:0,scale:.4,rotation:-90},{opacity:1,scale:1,rotation:0,duration:.7,ease:'back.out(1.7)'},0);tl.fromTo(root.querySelector('.headline'),{opacity:0,y:24},{opacity:1,y:0,duration:.45,ease:'power3.out'},.2);",
    }));
  });

  test("supports deterministic SVG stroke-draw animation properties", () => {
    assert.doesNotThrow(() => validateHyperframesAnimation({
      markup: "<svg viewBox='0 0 100 100'><path class='route' d='M10 50 L90 50' fill='none' stroke='#ccff00' stroke-width='4' stroke-dasharray='80' stroke-dashoffset='80'/></svg>",
      css: ".route{stroke-linecap:round}",
      animation: "tl.fromTo(root.querySelector('.route'),{strokeDashoffset:80,opacity:0},{strokeDashoffset:0,opacity:1,duration:1,ease:'power2.out'},0);",
    }));
  });

  test("rejects custom motion that outlives its editor layer", () => {
    const input = {
      markup: "<div class='title'>TITLE</div>",
      css: "",
      durationSeconds: 1,
    };
    assert.doesNotThrow(() => validateHyperframesAnimation({
      ...input,
      animation: "tl.to(root.querySelector('.title'),{opacity:1,duration:.8},0);",
    }));
    assert.throws(() => validateHyperframesAnimation({
      ...input,
      animation: "tl.to(root.querySelector('.title'),{opacity:1,duration:.8,delay:.3},0);",
    }), /after the layer duration/);
    assert.throws(() => validateHyperframesAnimation({
      ...input,
      markup: "<div class='title'></div><div class='title'></div><div class='title'></div>",
      animation: "tl.to(root.querySelectorAll('.title'),{opacity:1,duration:.5,stagger:.3},0);",
    }), /after the layer duration/);
  });

  test("rejects nondeterministic GSAP random strings", () => {
    for (const value of ["random(0, 100)", "+=random(10, 40)", "-=random(1, 5)"]) {
      assert.throws(() => validateHyperframesAnimation({
        markup: "<div class='title'>TITLE</div>",
        css: ".title{color:#fff}",
        animation: `tl.to(root.querySelector('.title'),{x:'${value}',duration:1},0);`,
      }), /safe strings, literals, or deterministic Math expressions/);
    }
    assert.throws(() => validateHyperframesAnimation({
      markup: "<div class='title'>TITLE</div>",
      css: ".title{color:#fff}",
      animation: "tl.to(root.querySelector('.title'),{x:Math.random(),duration:1},0);",
    }), /deterministic numeric Math functions/);
  });

  test("rejects invalid or unmatched GSAP selectors before an animation draft is created", () => {
    const markup = "<div class='known'></div>";
    assert.throws(() => validateHyperframesAnimation({
      markup,
      css: "",
      animation: "tl.to(root.querySelector('.missing'),{opacity:1,duration:1},0);",
    }), /does not match any element/);
    assert.throws(() => validateHyperframesAnimation({
      markup,
      css: "",
      animation: "const selector='.known';tl.to(root.querySelector(selector),{opacity:1,duration:1},0);",
    }), /one string literal/);
    assert.throws(() => validateHyperframesAnimation({
      markup,
      css: "",
      animation: "tl.to(root.querySelector('['),{opacity:1,duration:1},0);",
    }), /not valid CSS/);
  });

  test("rejects timelines that contain no real visual animation", () => {
    const input = { markup: "<div class='title'>TITLE</div>", css: "" };
    for (const animation of ["", ";", "tl.to(root.querySelector('.title'),{duration:1},0);", "tl.to(root.querySelector('.title'),{opacity:1,duration:0},0);"]) {
      assert.throws(() => validateHyperframesAnimation({ ...input, animation }), /Add GSAP timeline calls|visual property tween/);
    }
  });

  test("scopes local SVG definition IDs so layers cannot collide", () => {
    const source = '<svg><defs><linearGradient id="paint"><stop offset="0" stop-color="#fff"/></linearGradient></defs><rect id="shape" fill="url(#paint)" aria-labelledby="shape"/></svg>';
    const scoped = namespaceHyperframesMarkup(source, "layer-a");
    assert.match(scoped, /id="hf-layer-a-paint"/);
    assert.match(scoped, /id="hf-layer-a-shape" fill="url\(#hf-layer-a-paint\)" aria-labelledby="hf-layer-a-shape"/);
    assert.doesNotMatch(scoped, /id="paint"|url\(#paint\)/);
    assert.notEqual(namespaceHyperframesMarkup(source, "layer-b"), scoped);
    assert.throws(() => validateHyperframesAnimation({
      markup: '<svg><defs><linearGradient id="paint"/></defs><rect fill="url(https://example.com/paint)"/></svg>',
      css: "",
      animation: "tl.to(root.querySelector('rect'),{opacity:1,duration:1},0);",
    }), /local SVG definitions/);
  });

  test("rewrites ID selectors to the namespaced IDs emitted in the layer", () => {
    const animation = "tl.fromTo(root.querySelector('#ring'),{opacity:0},{opacity:1,duration:1},0);";
    const scoped = validateHyperframesAnimation({
      markup: '<svg><circle id="ring" fill="#fff"/></svg>',
      css: "",
      animation,
      namespace: "custom-layer",
    });
    assert.match(scoped, /querySelector\(\"#hf-custom-layer-ring\"\)/);
  });

  test("scopes CSS selector lists and rewrites their local ID targets", () => {
    const scoped = scopeHyperframesCss(".badge, #title:is(.active,.ready) { color: #fff; }", "hf-layer", "custom-layer");
    assert.match(scoped, /\.hf-layer \.badge/);
    assert.match(scoped, /\.hf-layer #hf-custom-layer-title:is\(/);
    assert.match(scoped, /\.ready\)/);
    assert.doesNotMatch(scoped, /#title\b/);
    assert.match(scoped, /color: #fff/);
  });

  test("groups adjacent same-engine overlays for rendering without merging timeline lanes", () => {
    const overlays = [
      { id: "top-remotion", elementId: "title", kind: "text", engine: "remotion", layerOrder: 3, startFrame: 0, durationInFrames: 60 },
      { id: "middle-hyperframes", elementId: "hyperframes-custom", kind: "element", engine: "hyperframes", layerOrder: 2, startFrame: 0, durationInFrames: 60 },
      { id: "bottom-remotion-background", elementId: "gradient-mesh", kind: "element", engine: "remotion", layerOrder: 0, startFrame: 0, durationInFrames: 60 },
      { id: "middle-remotion-title", elementId: "title", kind: "text", engine: "remotion", layerOrder: 1, startFrame: 0, durationInFrames: 60 },
    ];

    const groups = getEditorAnimationRenderGroups(overlays);
    assert.deepEqual(groups.map((group) => ({ engine: group.engine, ids: group.items.map((overlay) => overlay.id) })), [
      { engine: "remotion", ids: ["bottom-remotion-background", "middle-remotion-title"] },
      { engine: "hyperframes", ids: ["middle-hyperframes"] },
      { engine: "remotion", ids: ["top-remotion"] },
    ]);
    assert.equal(getEditorOverlayLanes(overlays).length, 4, "each ordered overlay remains individually editable in the timeline");
  });

  test("keeps timed clip positioning separate from the animated title child", async () => {
    const html = await createEditorHyperframesComposition({ document, mediaSources: { [document.assets[0].id]: "media/00000000-0000-4000-8000-000000000001.mp4" } });
    const parsed = parseHTML(html).document;
    const motionTween = html.indexOf('local.fromTo(motion,{opacity:0,y:38,scale:.92,rotation:-1.2}');
    const timelineRegistration = html.indexOf("window.__timelines.main=timeline");
    assert.ok(motionTween >= 0);
    assert.ok(timelineRegistration > motionTween, "register the timeline after all authored tweens");
    assert.match(html, /editor-title-accent/);
    assert.match(html, /id="editor-overlay-title-1" data-composition-id="editor-overlay-0-title-1" class="clip editor-overlay is-kinetic-title"/);
    assert.match(html, /id="editor-overlay-title-1"[^>]*data-start="0\.5" data-duration="2" data-track-index="0"/);
    assert.doesNotMatch(html, /timeline\.set\(el,\{autoAlpha:/);
    assert.doesNotMatch(html, /timeline\.fromTo\(el,\{autoAlpha:0,y:/);
    assert.match(html, /data-has-audio="true"/);
    assert.match(html, /data-duration="3" data-track-index="0"/);
    assert.ok([...parsed.querySelectorAll(".clip")].every((clip) => Number(clip.getAttribute("data-duration")) > 0), "every timed visual clip has an explicit positive duration");
    assert.match(html, /window\.__timelines\[id\]=local/);
    assert.match(html, /\.clip\{position:absolute;visibility:hidden/);
    assert.doesNotMatch(html, /timeline\.set\(el,\{opacity:(?:0|1)\}/);
  });

  test("leaves audio as a timed media primitive for the HyperFrames runtime", async () => {
    const audioAssetId = "00000000-0000-4000-8000-000000000002";
    const audioDocument = {
      ...document,
      tracks: [...document.tracks, { id: "audio-track", name: "Audio 1", kind: "audio" }],
      assets: [...document.assets, { id: audioAssetId, name: "music.mp3", key: "media/music.mp3", contentType: "audio/mpeg", size: 10, durationInFrames: 90, createdAt: "" }],
      clips: [...document.clips, { id: "audio-clip", assetId: audioAssetId, trackId: "audio-track", startFrame: 0, trimStartFrame: 0, durationInFrames: 90, volume: 0.5 }],
    };
    const html = await createEditorHyperframesComposition({
      document: audioDocument,
      mediaSources: {
        [document.assets[0].id]: "media/00000000-0000-4000-8000-000000000001.mp4",
        [audioAssetId]: "media/00000000-0000-4000-8000-000000000002.mp3",
      },
    });
    assert.match(html, /<audio id="audio-audio-clip" src="media\/00000000-0000-4000-8000-000000000002\.mp3" data-start="0" data-duration="3"/);
    assert.doesNotMatch(html, /<audio[^>]*class="clip"/);
  });

  test("keeps composition IDs unique when saved overlay IDs sanitize to the same value", async () => {
    const collisionDocument = {
      ...document,
      overlays: [
        { ...document.overlays[0], id: "title!", layerOrder: 0 },
        { ...document.overlays[0], id: "title?", layerOrder: 1 },
      ],
    };
    const html = await createEditorHyperframesComposition({ document: collisionDocument, mediaSources: {}, includeMedia: false });
    assert.match(html, /data-composition-id="editor-overlay-0-title"/);
    assert.match(html, /data-composition-id="editor-overlay-1-title"/);
  });

  test("can produce a transparent overlay-only composition for selected timeline layers", async () => {
    const html = await createEditorHyperframesComposition({
      document,
      mediaSources: {},
      overlayIds: ["title-1"],
      includeMedia: false,
      transparentBackground: true,
    });
    assert.match(html, /<body><div id="root"/);
    assert.match(html, /background:transparent/);
    assert.match(html, /data-editor-overlay="title-1"/);
    assert.doesNotMatch(html, /<video\b/);
  });

  test("preserves custom SVG animation source in the transparent HyperFrames export layer", async () => {
    const customDocument = {
      ...document,
      overlays: [{
        ...document.overlays[0],
        id: "custom-layer",
        elementId: "hyperframes-custom-code",
        engine: "hyperframes",
        hyperframes: {
          template: "custom-code",
          markup: "<svg viewBox='0 0 100 100'><path class='route' d='M10 50 L90 50' fill='none' stroke='#ccff00' stroke-width='4' stroke-dasharray='80' stroke-dashoffset='80'/></svg>",
          css: ".route{stroke-linecap:round}",
          animation: "tl.fromTo(root.querySelector('#route'),{strokeDashoffset:80,opacity:0},{strokeDashoffset:0,opacity:1,duration:1,ease:'power2.out'},0);",
          widthPercent: 100,
          heightPercent: 30,
        },
      }],
    };
    const html = await createEditorHyperframesComposition({
      document: customDocument,
      mediaSources: {},
      overlayIds: ["custom-layer"],
      includeMedia: false,
      transparentBackground: true,
    });
    const parsed = parseHTML(html).document;
    assert.match(html, /class="clip hf-custom-layer hf-custom-0-custom-layer"/);
    assert.match(html, /hf-custom-0-custom-layer>svg\{display:block;width:100%;height:100%\}/);
    assert.match(html, /data-composition-id="editor-overlay-0-custom-layer" class="clip hf-custom-layer/);
    assert.match(html, /data-start="0\.5" data-track-index="0"/);
    assert.match(html, /id="custom-layer"[^>]*data-start="0\.5" data-duration="2" data-track-index="0"/);
    assert.ok([...parsed.querySelectorAll(".clip")].every((clip) => Number(clip.getAttribute("data-duration")) > 0), "custom visual clips keep their explicit canonical durations");
    assert.match(html, /"custom-layer":2/);
    assert.match(html, /querySelector\('#hf-custom-layer-route'\)/);
    assert.match(html, /strokeDashoffset:80/);
    assert.match(html, /strokeDashoffset:0/);
    assert.match(html, /stroke-dasharray='80'/);
    assert.doesNotMatch(html, /<video\b/);
  });
});
