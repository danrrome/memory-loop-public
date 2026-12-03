const { withAppBuildGradle } = require('expo/config-plugins');

// Credentials stay in the build process environment, never in app config,
// generated Gradle source, JavaScript bundles, or the repository.
function applyReleaseSigning(source) {
  if (source.includes('// memory-loop-release-signing')) return source;
  const anchor = '    signingConfigs {';
  if (source.split(anchor).length !== 2) throw new Error('Android signing block changed; review the plugin.');
  let result = source.replace(anchor, `    // memory-loop-release-signing
    def memoryLoopSigningKeys = ['MEMORY_LOOP_ANDROID_KEYSTORE', 'MEMORY_LOOP_ANDROID_STORE_PASSWORD', 'MEMORY_LOOP_ANDROID_KEY_ALIAS', 'MEMORY_LOOP_ANDROID_KEY_PASSWORD']
    def memoryLoopSigningReady = memoryLoopSigningKeys.every { System.getenv(it) }
    signingConfigs {
        memoryLoopRelease {
            if (memoryLoopSigningReady) {
                storeFile file(System.getenv('MEMORY_LOOP_ANDROID_KEYSTORE'))
                storePassword System.getenv('MEMORY_LOOP_ANDROID_STORE_PASSWORD')
                keyAlias System.getenv('MEMORY_LOOP_ANDROID_KEY_ALIAS')
                keyPassword System.getenv('MEMORY_LOOP_ANDROID_KEY_PASSWORD')
            }
        }`);
  const pattern = /(release\s*\{[\s\S]*?)signingConfig signingConfigs\.debug/;
  if (!pattern.test(result)) throw new Error('Android release block changed; review the plugin.');
  result = result.replace(pattern, '$1signingConfig signingConfigs.memoryLoopRelease');
  return result + `
tasks.configureEach { task ->
    if (task.name == 'validateSigningRelease') {
        task.doFirst {
            if (!android.signingConfigs.memoryLoopRelease.storeFile) {
                throw new GradleException('Set the Memory Loop release signing environment before building a release.')
            }
        }
    }
}
`;
}
function withReleaseSigning(config, { required = false } = {}) {
  if (!required) return config;
  return withAppBuildGradle(config, mod => {
    if (mod.modResults.language !== 'groovy') throw new Error('Release signing requires the Groovy Android template.');
    mod.modResults.contents = applyReleaseSigning(mod.modResults.contents);
    return mod;
  });
}
module.exports = withReleaseSigning;
module.exports.applyReleaseSigning = applyReleaseSigning;
