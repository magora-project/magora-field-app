# Google Maps key for Android

The Map tab draws Google's map on Android, and Google requires an API key for it. On an iPhone it draws Apple's map, which needs no key. The web build shows a list and needs none.

The key is never in this repo or in a cloud session. It is set only where the app is built, as `GOOGLE_MAPS_ANDROID_KEY`, which `app.config.ts` puts in the Android manifest. A build without it still works: its Map tab says that there is no key and shows everything as a list.

## Before the first Android build

This is for whoever builds the app (David or Noah):

1. Choose the Android package name (for example with `eas build:configure`) and add it to `app.config.ts` as `android.package`. The app has none yet.
2. In the Google Cloud console, make a project with billing turned on, and enable **Maps SDK for Android**.
3. Create an API key. Restrict it to **Maps SDK for Android**, and to **Android apps** with the package name and the SHA-1 fingerprint of the signing certificate (`eas credentials` shows it). Add the Play app signing fingerprint too once the app is in the Play Console. Anyone can read the key out of an installed app, so these restrictions are what protect it.
4. Add it to EAS under the name `GOOGLE_MAPS_ANDROID_KEY`, with "sensitive" visibility, in the `development` environment (profile `local`) and in `preview` (profile `staging`). Do not start the name with `EXPO_PUBLIC_`.
5. Build, and open the Map tab. A grey background with a Google logo means that Google refused the key: check the restrictions in step 3.
