import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { applyReleaseSigning } = require("../plugins/with-release-signing.js");
test("production release signing uses private environment credentials while debug signing stays separate", () => {
  const source = `android {
    signingConfigs {
      debug { storeFile file('debug.keystore') }
    }
    buildTypes {
      debug { signingConfig signingConfigs.debug }
      release { signingConfig signingConfigs.debug }
    }
  }`;
  const output = applyReleaseSigning(source);
  assert.match(output, /release \{ signingConfig signingConfigs\.memoryLoopRelease/);
  assert.match(output, /debug \{ signingConfig signingConfigs\.debug/);
  assert.match(output, /storePassword System\.getenv\('MEMORY_LOOP_ANDROID_STORE_PASSWORD'\)/);
  assert.match(output, /validateSigningRelease/);
  assert.equal(applyReleaseSigning(output), output);
  assert.throws(() => applyReleaseSigning("android {}"), /signing block changed/);
});
