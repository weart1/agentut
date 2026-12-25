import type { ExpoConfig } from 'expo/config';

/** Everything the stores and the systems see about the app. A permission that is not listed here can never be asked for. */
const web = process.env.AGENTUT_WEB ?? 'https://agentut.com'; const api = process.env.AGENTUT_API ?? 'https://api.agentut.com'; const build = process.env.AGENTUT_BUILD ?? ''; const id = 'com.agentut.app'; const host = new URL(web).host;
const LINKS = ['/agents', '/approvals', '/runs', '/messages', '/open-app'];
const MIC = 'Agentut listens only while you say a task.';
const OFFICE = ['wordprocessingml.document', 'spreadsheetml.sheet', 'presentationml.presentation'].map((x) => `application/vnd.openxmlformats-officedocument.${x}`);
const config: ExpoConfig = {
  name: 'Agentut', slug: 'agentut', version: '1.0.0', scheme: 'agentut', orientation: 'portrait', userInterfaceStyle: 'light', icon: './assets/icon.png', platforms: ['ios', 'android', 'web'],
  ios: {
    bundleIdentifier: id, supportsTablet: true, associatedDomains: [`applinks:${host}`, `webcredentials:${host}`], config: { usesNonExemptEncryption: false },
    // Tasks run on the server, so the app needs no work in the background except silent pushes.
    infoPlist: { NSFaceIDUsageDescription: 'Agentut checks that it is you before an agent sends, pays or deletes.', NSSupportsLiveActivities: true, UIViewControllerBasedStatusBarAppearance: true },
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
  ],
  experiments: { typedRoutes: false, reactCompiler: false, inlineModules: { watchedDirectories: ['app-intents'] } } as ExpoConfig['experiments'],
  extra: { api, web, build },
};
export default config;
