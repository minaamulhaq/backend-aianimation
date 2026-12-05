const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

const sourcePath = path.join(__dirname, "..", "lib", "agent", "url-safety.ts");
const source = fs.readFileSync(sourcePath, "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const loadedModule = new Module(sourcePath, module);
loadedModule.filename = sourcePath;
loadedModule.paths = Module._nodeModulePaths(path.dirname(sourcePath));
loadedModule._compile(compiled, sourcePath);
const { isPrivateAddress, parsePublicMediaUrl } = loadedModule.exports;

test("URL imports accept public HTTPS hosts and reject unsafe URL schemes and ports", () => {
  assert.equal(parsePublicMediaUrl("https://cdn.example.com/video.mp4").hostname, "cdn.example.com");
  for (const url of ["http://cdn.example.com/video.mp4", "https://user:pass@cdn.example.com/video.mp4", "https://cdn.example.com:8443/video.mp4"]) {
    assert.throws(() => parsePublicMediaUrl(url));
  }
});

test("URL imports reject private, loopback, link-local, carrier-grade NAT, and reserved IPv4 ranges", () => {
  for (const ip of ["0.0.0.1", "10.1.2.3", "100.64.0.1", "127.0.0.1", "169.254.1.2", "172.20.0.1", "192.0.2.1", "192.168.1.1", "198.18.0.1", "198.51.100.1", "203.0.113.1", "224.0.0.1"]) {
    assert.equal(isPrivateAddress(ip), true, `${ip} must not be fetchable`);
  }
  assert.equal(isPrivateAddress("1.1.1.1"), false);
});

test("URL imports reject non-global, multicast, translated, and documentation IPv6 ranges", () => {
  for (const ip of ["::", "::1", "fc00::1", "fd12::1", "fe80::1", "ff02::1", "::ffff:192.168.1.1", "2001:0::1", "2001:db8::1", "2002::1", "3fff::1"]) {
    assert.equal(isPrivateAddress(ip), true, `${ip} must not be fetchable`);
  }
  assert.equal(isPrivateAddress("2001:4860:4860::8888"), false);
});
