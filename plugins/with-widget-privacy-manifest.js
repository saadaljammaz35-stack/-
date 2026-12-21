// App Store Connect rejects an upload when a binary calls one of Apple's "required reason" APIs
// without declaring why in a PrivacyInfo.xcprivacy. The app's own manifest comes from
// `ios.privacyManifests` in app.json. The widget extension that expo-widgets adds is a separate
// binary that embeds React Native and Expo modules, so it needs its own copy: this writes the same
// declarations into the extension's folder and adds the file to its Resources phase.
const fs = require('fs');
const path = require('path');
const plist = require('@expo/plist').default;
const { IOSConfig, withXcodeProject } = require('@expo/config-plugins');

const TARGET = 'ExpoWidgetsTarget';
const FILE = 'PrivacyInfo.xcprivacy';

module.exports = function withWidgetPrivacyManifest(config) {
  return withXcodeProject(config, (cfg) => {
    const project = cfg.modResults;
    const targetUuid = project.findTargetKey(TARGET);
    if (!targetUuid) {
      throw new Error(
        `with-widget-privacy-manifest: no ${TARGET} target. List this plugin before expo-widgets in app.json (mods run in reverse order).`,
      );
    }

    const declared = cfg.ios?.privacyManifests ?? {};
    const contents = plist.build({
      NSPrivacyTracking: false,
      NSPrivacyTrackingDomains: [],
      NSPrivacyCollectedDataTypes: [],
      NSPrivacyAccessedAPITypes: declared.NSPrivacyAccessedAPITypes ?? [],
    });
    const dir = path.join(cfg.modRequest.platformProjectRoot, TARGET);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, FILE), contents);

    // The xcode library's Resources lookups fall back to the app's own phase when a target has
    // none, which would copy this file into the app twice, so give the extension its own first.
    const objects = project.hash.project.objects;
    const ownsResources = () =>
      project.pbxNativeTargetSection()[targetUuid].buildPhases.some(
        (phase) => objects.PBXResourcesBuildPhase?.[phase.value],
      );
    if (!ownsResources()) {
      project.addBuildPhase([], 'PBXResourcesBuildPhase', 'Resources', targetUuid);
    }
    if (!ownsResources()) {
      throw new Error(`with-widget-privacy-manifest: could not add a Resources phase to ${TARGET}`);
    }
    cfg.modResults = IOSConfig.XcodeUtils.addResourceFileToGroup({
      filepath: FILE,
      groupName: TARGET,
      project,
      isBuildFile: true,
      verbose: true,
      targetUuid,
    });
    return cfg;
  });
};
