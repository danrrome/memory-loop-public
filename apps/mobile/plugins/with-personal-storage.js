const { withMainApplication, withDangerousMod } = require('expo/config-plugins');
const fs = require('node:fs/promises');
const path = require('node:path');

module.exports = function withPersonalStorage(config) {
  const personal = config.extra?.edition === 'personal';
  const registration = 'add(io.memoryloop.documents.PersonalStoragePackage())';
  config = withMainApplication(config, mod => {
    let text = mod.modResults.contents;
    text = text.replace(/\n\s*add\(io\.memoryloop\.documents\.PersonalStoragePackage\(\)\)/g, '');
    if (personal) {
      const marker = 'PackageList(this).packages.apply {';
      if (text.split(marker).length !== 2) throw Error('Personal storage package registration context changed.');
      text = text.replace(marker, marker + '\n          ' + registration);
    }
    mod.modResults.contents = text;
    return mod;
  });
  return withDangerousMod(config, ['android', async mod => {
    const dir = path.join(mod.modRequest.platformProjectRoot, 'app/src/main/java/io/memoryloop/documents');
    for (const name of ['PersonalStorageModule.java', 'PersonalStoragePackage.java']) {
      if (personal) {
        await fs.mkdir(dir, { recursive: true });
        await fs.copyFile(path.join(__dirname, 'native', name), path.join(dir, name));
      } else await fs.rm(path.join(dir, name), { force: true });
    }
    return mod;
  }]);
};
