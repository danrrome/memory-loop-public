const { getDefaultConfig } = require('expo/metro-config');
const path = require('node:path');
const config = getDefaultConfig(__dirname);
// Keep release bundle transformation within the workstation memory budget.
config.maxWorkers = 1;
// Share only the existing pure source modules. Do not watch collections,
// backups, keys, or the rest of the workstation's project tree.
config.watchFolders = [...config.watchFolders, path.resolve(__dirname, '../../src')];
// Shared pure modules resolve their parser from the mobile lockfile even when
// the operator has not installed the server's separate node_modules tree.
config.resolver.nodeModulesPaths = [...new Set([path.resolve(__dirname, 'node_modules'), ...(config.resolver.nodeModulesPaths || [])])];
module.exports = config;
