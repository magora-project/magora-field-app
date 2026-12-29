import type { ExpoConfig } from 'expo/config';

// The `local` EAS profile (eas.json) reaches a laptop's stack over plain http,
// which Android refuses in a release build. iOS already allows it on a local network.
const localBuild = process.env.EXPO_PUBLIC_APP_ENV === 'local';

const config: ExpoConfig = {
  name: 'Magora',
  slug: 'magora-field-app',
  scheme: 'magora',
  version: '1.0.0',
  orientation: 'portrait',
  icon: './assets/images/icon.png',
  userInterfaceStyle: 'automatic',
  ios: {
    infoPlist: {
      UIBackgroundModes: ['audio'],
    },
  },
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
