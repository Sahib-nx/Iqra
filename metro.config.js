const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// Allow bundling offline PDF.js legacy UMD scripts as plain text assets
// (so Metro does not parse them as React Native app modules).
config.resolver.assetExts.push('txt');

module.exports = config;
