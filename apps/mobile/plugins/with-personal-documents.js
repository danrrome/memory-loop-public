const { withAndroidManifest, withDangerousMod } = require('expo/config-plugins');
const fs = require('node:fs/promises');
const path = require('node:path');

// Install the read-only Files provider only in Personal. Service never exposes
// a local collection or its account data through Android's document picker.
module.exports = function withPersonalDocuments(config) {
  const personal = config.extra?.edition === 'personal';
  config = withAndroidManifest(config, mod => {
    const app = mod.modResults.manifest.application[0];
    const name = 'io.memoryloop.documents.PersonalDocumentsProvider';
    app.provider = (app.provider || []).filter(p => ![name, 'io.memoryloop.documents.PersonalTransferProvider'].includes(p.$['android:name']));
    if (personal) app.provider.push({ $: { 'android:name': name, 'android:authorities': config.android.package + '.documents', 'android:exported': 'true', 'android:grantUriPermissions': 'true', 'android:permission': 'android.permission.MANAGE_DOCUMENTS' }, 'intent-filter': [{ action: [{ $: { 'android:name': 'android.content.action.DOCUMENTS_PROVIDER' } }] }] });
    if (personal) app.provider.push({ $: { 'android:name': 'io.memoryloop.documents.PersonalTransferProvider', 'android:authorities': config.android.package + '.transfer', 'android:exported': 'true', 'android:permission': 'android.permission.DUMP' } });
    return mod;
  });
  return withDangerousMod(config, ['android', async mod => {
    const dir = path.join(mod.modRequest.platformProjectRoot, 'app/src/main/java/io/memoryloop/documents');
    if (personal) {
      await fs.mkdir(dir, { recursive: true });
      for (const name of ['PersonalDocumentsProvider.java', 'PersonalSnapshot.java', 'PersonalTransferProvider.java']) await fs.copyFile(path.join(__dirname, 'native', name), path.join(dir, name));
    } else {
      for (const name of ['PersonalDocumentsProvider.java', 'PersonalSnapshot.java', 'PersonalTransferProvider.java']) await fs.rm(path.join(dir, name), { force: true });
    }
    return mod;
  }]);
};
