const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const source = fs.readFileSync(path.join(__dirname, "../lib/editor/compositor-graph.ts"), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const loaded = { exports: {} };
new Function("exports", compiled)(loaded.exports);
const { buildEditorCompositeFilterGraph } = loaded.exports;

describe("editor animation-layer compositor graph", () => {
  test("composites each transparent layer in the input order", () => {
    assert.equal(buildEditorCompositeFilterGraph(3),
      "[0:v][1:v]overlay=0:0:eof_action=pass:format=auto[composite0];[composite0][2:v]overlay=0:0:eof_action=pass:format=auto[composite1];[composite1][3:v]overlay=0:0:eof_action=pass:format=auto[composite2]");
  });

  test("accepts no layers and rejects invalid or excessive counts", () => {
    assert.equal(buildEditorCompositeFilterGraph(0), "");
    assert.throws(() => buildEditorCompositeFilterGraph(-1), /zero to 24/);
    assert.throws(() => buildEditorCompositeFilterGraph(1.5), /zero to 24/);
    assert.throws(() => buildEditorCompositeFilterGraph(25), /zero to 24/);
  });
});
