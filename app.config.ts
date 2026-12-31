import type { ExpoConfig } from 'expo/config';

// The `local` EAS profile (eas.json) reaches a laptop's stack over plain http,
// which Android refuses in a release build. iOS has a setting of its own for it, below.
const localBuild = process.env.EXPO_PUBLIC_APP_ENV === 'local';

// As src/lib/config.ts has it: a build that is not told it is a staging one is a local one.
const staging = process.env.EXPO_PUBLIC_APP_ENV === 'staging';

// Google's map on Android needs a key, set only where the app is built (docs/android-map-key.md).
const androidMapKey = process.env.GOOGLE_MAPS_ANDROID_KEY;

const config: ExpoConfig = {
  name: 'Magora',
  slug: 'magora-field-app',
  scheme: 'magora',
  version: '1.0.0',
  orientation: 'portrait',
  icon: './assets/images/icon.png',
  userInterfaceStyle: 'automatic',
  ios: {
    // A bundle ID belongs to whichever Apple team registers it first, and a first try may use
    // a free Apple Account. So only a staging build uses the real one, which leaves it for the
    // team that will publish the app. The real one can change until the first upload to Apple.
    bundleIdentifier: staging ? 'org.magora.field' : 'org.magora.field.local',
    // The app's only encryption is iOS's own https, which is exempt from the export papers.
    config: { usesNonExemptEncryption: false },
    infoPlist: {
      UIBackgroundModes: ['audio'],
      // Only a local build reaches a computer on the Wi-Fi: over plain http, and iOS asks first.
      ...(!staging && {
        NSAppTransportSecurity: { NSAllowsLocalNetworking: true },
        NSLocalNetworkUsageDescription: 'This test build of Magora gets its sample data from a Mac on your Wi-Fi, and sends your Listens there.',
      }),
    },
  },
  android: androidMapKey ? { config: { googleMaps: { apiKey: androidMapKey } } } : {},
  // Whether there is a key, not the key: the app says so when there is none.
  extra: { androidMapKey: Boolean(androidMapKey) },
  web: {
    bundler: 'metro',
    output: 'single',
    favicon: './assets/images/favicon.png',
  },
  plugins: [
    'expo-router',
    [
      'expo-splash-screen',
      {
        backgroundColor: '#208AEF',
        image: './assets/images/splash-icon.png',
        imageWidth: 76,
      },
    ],
    [
      'expo-audio',
      {
        microphonePermission: 'Magora listens to the place around you to hear who is singing.',
        enableBackgroundRecording: true,
      },
    ],
    [
      'expo-location',
      {
        locationWhenInUsePermission:
          "Magora uses this spot's location to hear who's here. If you post, your pin is rounded to about a block.",
        // Only while the app is in use, and nothing about motion.
        locationAlwaysPermission: false,
        locationAlwaysAndWhenInUsePermission: false,
        locationFullAccuracyPermission: false,
        motionUsagePermission: false,
      },
    ],
    ...(localBuild ? [['expo-build-properties', { android: { usesCleartextTraffic: true } }] as [string, unknown]] : []),
  ],
  experiments: {
    typedRoutes: true,
  },
};

export default config;
