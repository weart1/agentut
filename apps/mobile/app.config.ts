import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ExpoConfig } from 'expo/config';
import { AndroidConfig, withAndroidManifest, withDangerousMod, type ConfigPlugin } from 'expo/config-plugins';

/** Everything the stores and the systems see about the app. A permission that is not listed here can never be asked for. */
const web = process.env.AGENTUT_WEB ?? 'https://agentut.com'; const api = process.env.AGENTUT_API ?? 'https://api.agentut.com'; const build = process.env.AGENTUT_BUILD ?? ''; const id = 'com.agentut.app'; const host = new URL(web).host;
const LINKS = ['/agents', '/approvals', '/runs', '/messages', '/open-app'];
const MIC = 'Agentut listens only while you say a task.';
const OFFICE = ['wordprocessingml.document', 'spreadsheetml.sheet', 'presentationml.presentation'].map((x) => `application/vnd.openxmlformats-officedocument.${x}`);
/**
 * The API answers only with a certificate that leads to the roots of Amazon, so a certificate that somebody has put on the phone opens nothing.
 * These are digests of the keys of all five roots (https://www.amazontrust.com/repository/). The certificate of the API itself may change any time.
 */
const PINS = ['++MBgDH5WGvL9Bcn5Be30cRcL0f5O+NyoXuWtQdX1aI=', 'f0KW/FtqTjs108NpYj42SrGvOB2PpxIVM8nWxjPqJGE=', 'NqvDJlas/GRcYbcWE8S/IceH9cq77kg0jVhZeAPXq8k=', '9+ze1cZgR9KO1kZrVDxA4HQ6voHRCSVNz4RdTCx4U8U=', 'KwccWaCgrnaw6tsrrSO61FgLacNgG2MMLq8GE6+oP5I='];
const address = new URL(api); const pinned = address.protocol === 'https:' && process.env.AGENTUT_PINS !== 'off'; // off only for a copy of the API that lives outside of Amazon
const withPins: ConfigPlugin = (c) => withDangerousMod(withAndroidManifest(c, (x) => { AndroidConfig.Manifest.getMainApplicationOrThrow(x.modResults).$['android:networkSecurityConfig'] = '@xml/network_security'; return x; }), ['android', (x) => {
  const d = join(x.modRequest.platformProjectRoot, 'app/src/main/res/xml'); mkdirSync(d, { recursive: true });
  writeFileSync(join(d, 'network_security.xml'), `<?xml version="1.0" encoding="utf-8"?>\n<network-security-config>\n  <base-config cleartextTrafficPermitted="false" />\n  <domain-config cleartextTrafficPermitted="false">\n    <domain includeSubdomains="false">${address.hostname}</domain>\n    <pin-set>\n${PINS.map((p) => `      <pin digest="SHA-256">${p}</pin>\n`).join('')}    </pin-set>\n  </domain-config>\n</network-security-config>\n`); return x;
}]);
const config: ExpoConfig = {
  name: 'Agentut', slug: 'agentut', version: '1.0.0', scheme: 'agentut', orientation: 'portrait', userInterfaceStyle: 'light', icon: './assets/icon.png', platforms: ['ios', 'android', 'web'],
  ios: {
    bundleIdentifier: id, supportsTablet: true, associatedDomains: [`applinks:${host}`, `webcredentials:${host}`], entitlements: { 'com.apple.developer.devicecheck.appattest-environment': 'production' }, config: { usesNonExemptEncryption: false },
    // Tasks run on the server, so the app needs no work in the background except silent pushes.
    infoPlist: { NSFaceIDUsageDescription: 'Agentut checks that it is you before an agent sends, pays or deletes.', NSSupportsLiveActivities: true, UIViewControllerBasedStatusBarAppearance: true, ...(address.protocol === 'https:' ? { NSAppTransportSecurity: { NSAllowsArbitraryLoads: false, ...(pinned ? { NSPinnedDomains: { [address.hostname]: { NSIncludesSubdomains: false, NSPinnedCAIdentities: PINS.map((p) => ({ 'SPKI-SHA256-BASE64': p })) } } } : {}) } } : {}) },
    privacyManifests: {
      NSPrivacyTracking: false, NSPrivacyTrackingDomains: [],
      NSPrivacyCollectedDataTypes: ([['EmailAddress', true], ['Name', true], ['UserID', true], ['DeviceID', true], ['PurchaseHistory', true], ['OtherUserContent', true], ['CustomerSupport', true], ['CrashData', false], ['ProductInteraction', true]] as const).map(([t, linked]) => ({ NSPrivacyCollectedDataType: `NSPrivacyCollectedDataType${t}`, NSPrivacyCollectedDataTypeLinked: linked, NSPrivacyCollectedDataTypeTracking: false, NSPrivacyCollectedDataTypePurposes: [t === 'CrashData' || t === 'ProductInteraction' ? 'NSPrivacyCollectedDataTypePurposeAnalytics' : 'NSPrivacyCollectedDataTypePurposeAppFunctionality'] })),
      NSPrivacyAccessedAPITypes: [{ NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryUserDefaults', NSPrivacyAccessedAPITypeReasons: ['CA92.1', '1C8F.1'] }, { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryFileTimestamp', NSPrivacyAccessedAPITypeReasons: ['C617.1'] }, { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryDiskSpace', NSPrivacyAccessedAPITypeReasons: ['85F4.1'] }, { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategorySystemBootTime', NSPrivacyAccessedAPITypeReasons: ['35F9.1'] }],
    },
  },
  android: {
    package: id, allowBackup: false, adaptiveIcon: { foregroundImage: './assets/adaptive.png', monochromeImage: './assets/mono.png', backgroundColor: '#1453ff' },
    intentFilters: [{ action: 'VIEW', autoVerify: true, data: LINKS.map((pathPrefix) => ({ scheme: 'https', host, pathPrefix })), category: ['BROWSABLE', 'DEFAULT'] }],
    // Location, calls, SMS, all files, accessibility and the wide list of apps are blocked, even if a library asks for them.
    blockedPermissions: ['ACCESS_FINE_LOCATION', 'ACCESS_COARSE_LOCATION', 'ACCESS_BACKGROUND_LOCATION', 'ACCESS_MEDIA_LOCATION', 'READ_CALL_LOG', 'CALL_PHONE', 'READ_PHONE_STATE', 'READ_SMS', 'RECEIVE_SMS', 'SEND_SMS', 'MANAGE_EXTERNAL_STORAGE', 'WRITE_EXTERNAL_STORAGE', 'QUERY_ALL_PACKAGES', 'BIND_ACCESSIBILITY_SERVICE', 'SYSTEM_ALERT_WINDOW', 'READ_MEDIA_AUDIO', 'WRITE_CALENDAR'].map((p) => `android.permission.${p}`),
    ...(process.env.GOOGLE_SERVICES_JSON ? { googleServicesFile: process.env.GOOGLE_SERVICES_JSON } : {}),
  },
  web: { bundler: 'metro', output: 'single', favicon: './assets/icon.png' },
  plugins: [
    'expo-router', 'expo-font', 'expo-image', 'expo-localization', 'expo-web-browser', 'expo-asset',
    ['expo-build-properties', { android: { minSdkVersion: 30, targetSdkVersion: 36, compileSdkVersion: 36, enableMinifyInReleaseBuilds: true, enableShrinkResourcesInReleaseBuilds: true, usesCleartextTraffic: false }, ios: {} }],
    ['expo-splash-screen', { image: './assets/splash.png', imageWidth: 160, backgroundColor: '#ffffff' }],
    ['expo-secure-store', { faceIDPermission: 'Agentut checks that it is you before an agent sends, pays or deletes.', configureAndroidBackup: false }],
    ['expo-local-authentication', { faceIDPermission: 'Agentut checks that it is you before an agent sends, pays or deletes.' }],
    ['expo-notifications', { icon: './assets/notification.png', color: '#1453ff', defaultChannel: 'default' }],
    ['expo-media-library', { photosPermission: 'Agentut looks for copies of photos and large videos on this phone. Photos are not sent anywhere.', savePhotosPermission: false, isAccessMediaLocationEnabled: false, granularPermissions: ['photo', 'video'], preventAutomaticLimitedAccessAlert: true }],
    ['expo-contacts', { contactsPermission: 'Agentut looks for people that are saved twice. Contacts are not sent anywhere.' }],
    ['expo-calendar', { calendarPermission: 'Agentut shows the events of your day to the agent you choose, so it can build a plan.', remindersPermission: false }],
    ['expo-image-picker', { photosPermission: false, cameraPermission: 'Agentut takes a picture of a document that you add to a task.', microphonePermission: MIC }],
    ['expo-speech-recognition', { microphonePermission: MIC, speechRecognitionPermission: 'Agentut turns your words into the text of a task.' }],
    ['expo-sharing', { ios: { enabled: true, extensionBundleIdentifier: `${id}.share`, appGroupId: `group.${id}`, activationRule: { supportsText: true, supportsWebUrlWithMaxCount: 1, supportsWebPageWithMaxCount: 1, supportsImageWithMaxCount: 5, supportsFileWithMaxCount: 5 } }, android: { enabled: true, singleShareMimeTypes: ['text/*', 'image/*', 'application/pdf', 'application/json', ...OFFICE], multipleShareMimeTypes: ['image/*', 'application/pdf'] } }],
    ['expo-widgets', { bundleIdentifier: `${id}.widgets`, groupIdentifier: `group.${id}`, enablePushNotifications: true, enableAndroid: true, widgets: [{ name: 'DayPlan', displayName: 'Your day', description: 'The plan of the day and the decisions that wait for you', ios: { supportedFamilies: ['systemSmall', 'systemMedium', 'accessoryRectangular'] }, android: { minWidth: 180, minHeight: 110, targetCellWidth: 3, targetCellHeight: 2, resizeMode: 'horizontal|vertical' } }] }],
    'expo-app-intents', 'expo-iap',
    ['expo-quick-actions', { androidIcons: { shortcut_day: { foregroundImage: './assets/shortcut-day.png', backgroundColor: '#1453ff' }, shortcut_hand: { foregroundImage: './assets/shortcut-hand.png', backgroundColor: '#1453ff' } } }],
    ...(pinned ? [withPins as any] : []),
  ],
  experiments: { typedRoutes: false, reactCompiler: false, inlineModules: { watchedDirectories: ['app-intents'] } } as ExpoConfig['experiments'],
  extra: { api, web, build },
};
export default config;
