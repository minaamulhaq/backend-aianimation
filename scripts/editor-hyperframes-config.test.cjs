const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const source = fs.readFileSync(path.join(__dirname, "../lib/hyperframes/lambda-config.ts"), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const loaded = { exports: {} };
new Function("exports", "process", compiled)(loaded.exports, process);
const { readHyperframesLambdaConfig } = loaded.exports;

describe("HyperFrames Lambda configuration", () => {
  test("keeps development on the local renderer when only Remotion has a region", () => {
    assert.equal(readHyperframesLambdaConfig({ REMOTION_AWS_REGION: "us-east-1" }, "development"), null);
  });

  test("requires the HyperFrames stack in production", () => {
    assert.throws(
      () => readHyperframesLambdaConfig({ REMOTION_AWS_REGION: "us-east-1" }, "production"),
      /HyperFrames Lambda must be configured for production exports/,
    );
  });

  test("allows an explicitly configured HyperFrames stack to reuse the Remotion region", () => {
    assert.deepEqual(readHyperframesLambdaConfig({
      REMOTION_AWS_REGION: "us-east-1",
      HYPERFRAMES_LAMBDA_BUCKET: "render-bucket",
      HYPERFRAMES_LAMBDA_STATE_MACHINE_ARN: "arn:aws:states:us-east-1:123456789012:stateMachine:render",
    }, "production"), {
      region: "us-east-1",
      bucketName: "render-bucket",
      stateMachineArn: "arn:aws:states:us-east-1:123456789012:stateMachine:render",
    });
  });

  test("rejects incomplete HyperFrames settings", () => {
    assert.throws(
      () => readHyperframesLambdaConfig({ HYPERFRAMES_LAMBDA_BUCKET: "render-bucket" }, "development"),
      /HyperFrames Lambda is partially configured/,
    );
  });
});
