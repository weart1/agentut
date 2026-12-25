const { getDefaultConfig } = require('expo/metro-config');
// The packages of the workspace are plain modules with "exports", which Metro reads by itself.
module.exports = getDefaultConfig(__dirname);
