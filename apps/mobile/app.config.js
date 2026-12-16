// A public project identifier enables device registration. Native credentials
// are provisioned separately by the person packaging the app.
const projectId = process.env.HIVE_EXPO_PROJECT_ID;
if (projectId && !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(projectId))
  throw Error('HIVE_EXPO_PROJECT_ID must be a project UUID.');

module.exports = {
  name: 'Hive',
  slug: 'hive-companion',
  version: '0.1.0',
  icon: './icon.png',
  userInterfaceStyle: 'automatic',
  updates: { enabled: false },
  ios: {
    bundleIdentifier: 'dev.hive.companion',
    supportsTablet: true,
    infoPlist: {
      NSAppTransportSecurity: { NSAllowsLocalNetworking: true },
      NSMicrophoneUsageDescription: 'Dictate an editable message on this device.',
    },
  },
  android: {
    package: 'dev.hive.companion',
    allowBackup: false,
    permissions: ['android.permission.RECORD_AUDIO'],
    blockedPermissions: [
      'android.permission.CAMERA',
      'android.permission.READ_EXTERNAL_STORAGE',
      'android.permission.WRITE_EXTERNAL_STORAGE',
    ],
    ...(process.env.HIVE_GOOGLE_SERVICES_FILE
      ? { googleServicesFile: process.env.HIVE_GOOGLE_SERVICES_FILE }
      : {}),
  },
  plugins: ['expo-secure-store', './withLoopback', ...(projectId ? ['expo-notifications'] : [])],
  ...(projectId ? { extra: { eas: { projectId } } } : {}),
};
