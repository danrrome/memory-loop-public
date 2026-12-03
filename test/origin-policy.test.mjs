import test from "node:test";
import assert from "node:assert/strict";
import { createOriginPolicy, EXTENSION_CLIENT_MARKER } from "../src/origin-policy.mjs";

const extensionId = "abcdefghijklmnopabcdefghijklmnop";
const chromeOrigin = `chrome-extension://${extensionId}`;
const trusted = createOriginPolicy({ publicOrigin: "https://study.example.org", chromeExtensionIds: extensionId });

test("web origins use an exact deployment allowlist", () => {
  for (const origin of ["https://study.example.org", "http://127.0.0.1:8765", "http://localhost:8765"]) assert.equal(trusted(origin), true);
  for (const origin of ["https://evil.example", "https://study.example.org.evil.example", "https://study.example.org:8443"]) assert.equal(trusted(origin), false);
  assert.equal(createOriginPolicy({ publicOrigin: "", chromeExtensionIds: "" })(chromeOrigin, { isPreflight: true }), false);
});

test("only configured Chrome IDs with a client marker can send requests", () => {
  assert.equal(trusted(chromeOrigin), false);
  assert.equal(trusted(chromeOrigin, { extensionMarker: EXTENSION_CLIENT_MARKER }), true);
  assert.equal(trusted(chromeOrigin, { isPreflight: true }), true);
  assert.equal(trusted("chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", { extensionMarker: EXTENSION_CLIENT_MARKER }), false);
});

test("Firefox UUIDs require the client marker; empty preflight is denied", () => {
  const origin = "moz-extension://1a2b3c4d-1234-5678-9abc-1234567890ab";
  assert.equal(trusted(origin), false);
  assert.equal(trusted(origin, { extensionMarker: EXTENSION_CLIENT_MARKER }), true);
  assert.equal(trusted(origin, { isPreflight: true }), true);
  assert.equal(trusted("", { isPreflight: true }), false);
  assert.equal(trusted(""), true);
});

test("invalid deployment allowlists fail closed", () => {
  for (const publicOrigin of ["https://user:secret@study.example.org", "file:///tmp/file", "https://study.example.org/path", "https://study.example.org?x=1"]) assert.throws(() => createOriginPolicy({ publicOrigin, chromeExtensionIds: "" }));
  assert.throws(() => createOriginPolicy({ publicOrigin: "", chromeExtensionIds: "*" }));
});
