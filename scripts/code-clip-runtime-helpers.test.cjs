const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");

const source = fs.readFileSync("lib/code-clips/runtime-helpers.ts", "utf8");
const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const moduleExports = {};
new Function("exports", code)(moduleExports);
const { editorCodeHelpers } = moduleExports;

test("M.ease supports callable and named easing forms", () => {
  assert.equal(editorCodeHelpers.ease(0.5), 0.5);
  assert.equal(editorCodeHelpers.ease(0.5, "outCubic"), 0.875);
  assert.equal(editorCodeHelpers.ease.outCubic(0.5), 0.875);
  assert.ok(Object.isFrozen(editorCodeHelpers.ease));
});
