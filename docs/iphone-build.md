# Magora on your iPhone: the first try

This puts the app on your own iPhone, using made-up sample data on your Mac over the same Wi-Fi. It is for plan Task 18, Step 1.

**Not tested yet:** these steps were written and checked in a Linux cloud session. Nobody has built, signed or run the app on a Mac or an iPhone. If a step does not match what you see, stop there and send the last lines on the screen.

## Which way to build

| | A. On your Mac, with Xcode (**recommended**) | B. Expo's build service (`eas build --profile local`) |
|---|---|---|
| Accounts | A free Apple Account. The one on your iPhone will do. | An Expo account, and a paid Apple Developer membership |
| Cost | Nothing | $99 a year to Apple. Expo's free plan includes 15 iPhone builds. |
| How long the app opens for | **7 days**, then build again. Up to a year with a paid membership. | Not stated by Apple or Expo in the pages we could read. Usually about a year. |
| What leaves your Mac | Signing requests to Apple, and downloads of the tools. Not the code. | The code goes to Expo, and the Mac's address and the sample data's key have to be saved there |

Use A. It costs nothing, and the only account you need is a free Apple Account. The rest of this page is A.

A free account can have 3 apps on a phone at a time, and nobody else can install your build.

**Later, for TestFlight:** the paid membership, the app added in App Store Connect, and a staging server to point it at (Spec 2, not ready). A TestFlight build works for 90 days.

## 1. Set up the Mac (once)

You need about 60 GB free, and time for large downloads. Paste each command into the **Terminal** app and press Return. When it asks for your Mac password, nothing shows while you type it.

First update the Mac, in System Settings > General > Software Update. The current Xcode, 27.3, needs macOS Tahoe 26.6 or later. If the Mac cannot get that version, stop and tell us.

1. **Xcode.** Install it from the App Store, open it once, accept the terms, and let it install **iOS** support. You need Xcode 26.4 or later. Then run:

   ```bash
   sudo xcode-select -s /Applications/Xcode.app/Contents/Developer
   xcodebuild -version
   ```

   You should see `Xcode 26.4` or a higher number.
2. **Homebrew**, which installs the other tools. Run `brew --version`. If it says `command not found`, install it from [brew.sh](https://brew.sh), and run the "Next steps" lines it prints at the end.
3. **Node and CocoaPods:**

   ```bash
   brew install node@24 cocoapods
   brew link --overwrite --force node@24
   node --version
   ```

   You should see `v24.` and some numbers. If you see another version, close Terminal, open it again, and run `node --version` once more.
4. **Docker Desktop**, which runs the sample data. Get it from [docker.com](https://www.docker.com/products/docker-desktop/): "Apple silicon" if About This Mac says Apple M1 or later, otherwise "Intel". Open it, accept the terms and its recommended settings. You can skip its sign-in. Wait until it says that the engine is running.
5. **The Supabase tool**, in the exact version that this app is tested with:

   ```bash
   (cd "$(mktemp -d)" &&
   curl -fsSL -o s.tar.gz "https://github.com/supabase/cli/releases/download/v2.118.0/supabase_2.118.0_darwin_$(uname -m | sed s/x86_64/amd64/).tar.gz" &&
   shasum -a 256 s.tar.gz | grep -E '^(201a4613c60700c0d6fed07528344c27ad6556cd9c50d2c313c1672094f37477|81ab3e67d85f6e4fa71deb18860ef252a6826eef9dad9d494259735d61a55adc) ' &&
   tar -xzf s.tar.gz && install -m 755 supabase supabase-go "$(brew --prefix)/bin/")
   supabase --version
   ```

   The last line should be `2.118.0`.
6. **The app's code**, in your home folder. If you already have it, run only the last three lines.

   ```bash
   cd ~ && git clone https://github.com/magora-project/magora-field-app.git
   cd ~/magora-field-app
   git switch main && git pull
   npm ci
   ```

   `npm ci` should end without a line that starts with `npm error`.

If your copy of the code is somewhere else, use that folder in place of `~/magora-field-app` everywhere below.

## 2. Start the sample data

Use your home or another private Wi-Fi. **Anyone on the same Wi-Fi can read and change everything in it**, including recordings you make and exactly where you made them. So never do this on a café, hotel or office network.

```bash
cd ~/magora-field-app
FIELD_STACK=1 bash scripts/cloud-session-start.sh
```

You should see `STACK READY`. The first time downloads a few GB, and it gives up after about 9 minutes. If you see `STACK FAILED`, look at the words after it:

- `docker (not installed)`: open Docker Desktop, wait until its engine is running, open a new Terminal window, and run it again.
- `supabase CLI (not installed ...)`: do section 1, point 5. Ignore the script that it names, which is not for a Mac.
- Anything else: run it again. It keeps what it has downloaded. If it fails twice at the same words, run `open -R .stack/session-start.log`, which shows a file in Finder, and send us that file.

**Each time you run this, it starts afresh.** Your Listens and accounts in the sample data are gone. If you were already signed in on the phone, see "Signed in from before" below.

Now check that the phone can reach it. Turn on Wi-Fi on the Mac, even if it also has a network cable. Put the iPhone on the same Wi-Fi, and run:

```bash
node scripts/iphone-build.mjs --check
```

You should see `The sample data is running`, and an address such as `http://192.168.1.20:54324`. **Open that address in Safari on the iPhone.** You should see a mailbox page called Mailpit.

If Safari cannot open it:

- If the Mac asks whether to allow incoming connections for Docker, click **Allow**.
- On the Mac, look in System Settings > Network > Firewall. If it is on, click **Options**, turn off "Block all incoming connections", and set any Docker entry to allow.
- In Docker Desktop's settings, under network, ports must not be limited to localhost.
- Turn off any VPN on both. Do not use a guest Wi-Fi: those often keep devices apart.

Do not go on until Safari shows the page. The app would have the same trouble.

## 3. Get Xcode and the iPhone ready (once)

1. **Sign in to Xcode.** Open Xcode > Settings > Apple Accounts (called Accounts in some versions), and add your Apple Account.
2. Select the account, then the team called **Personal Team**, and click **Manage Certificates**. Click **+** and choose **Apple Development**. You should see one certificate in the list.
3. Connect the iPhone with a cable and unlock it. If it asks, tap **Trust** and enter its passcode.
4. Pair it with Xcode. In Xcode 27, run `open -a DeviceHub` in Terminal. In Xcode 26, open Window > Devices and Simulators. Your iPhone should be in the list at the side. Select it, pair it if it asks, and wait until it has finished preparing it.
5. On the iPhone, open Settings > Privacy & Security, and turn on **Developer Mode** near the bottom. Tap **Restart**. After the restart, swipe up, tap **Enable**, and enter the passcode. If Developer Mode is not in the list, do point 4 above first.

## 4. Build and install

Keep the iPhone connected and unlocked.

```bash
cd ~/magora-field-app
node scripts/iphone-build.mjs
```

It finds the Mac's Wi-Fi address and builds it into the app. There is nothing to type in or copy. The first build is slow.

- If it asks for a **device**, choose the line with a plug or a globe in front of your iPhone's name. The lines with neither, such as "iPhone 17", are simulators on the Mac.
- If it asks for a **development team**, choose your Personal Team.
- If the Mac asks to let `codesign` use a key, enter your **Mac password** and click **Always Allow**. It can ask more than once.
- If it says that the phone is **locked**, unlock it and press Return.

You should see `Done`, and **Magora** on the iPhone. If it is not on the iPhone, you may have chosen a simulator: run it again.

The first time, the install can work but the app is not allowed to open ("Untrusted Developer"), and the script says that it did not finish. That is expected. On the iPhone, open Settings > General > VPN & Device Management, tap your Apple Account, and tap **Trust**. The phone needs the internet for this. Then open Magora by hand. You do not have to build again.

**The first time you open it,** the iPhone asks whether Magora may find devices on your local network. Tap **Allow**. The first screen may already say "Check your connection". If so, tap **Try again**. If you tapped Don't Allow, turn it on in the iPhone's Settings > Privacy & Security > Local Network > Magora.

You can now unplug the cable.

## 5. Ten minutes of things to try

Stay on the Wi-Fi, with the Mac awake.

1. **Today.** You should see "Newest Listens, from anyone", with birds in it.
2. **Map.** You should see Apple's map with pins in Texas and Colorado. Move and zoom it: the list changes. Tap **Show all** to get everything back. Tap **Open** beside a place in the list, then **Back**.
3. **Listen.** Tap **Start listening** and allow the microphone. Talk for 20 seconds: the ring should move with the sound. Tap **Stop**, and allow the location when asked.
4. **Sign in** when it asks: tap **Sign in**, type an address, and tap **Send code**. Any made-up address works, such as `me@example.com`. **No real email is sent.** The code is in the mailbox page from section 2: on the phone in Safari, or on the Mac at <http://127.0.0.1:54324>. Switch back to Magora and type it in. Do not close Magora in between, or the take is lost.
5. **The result.** After a few seconds it says "1 voice at this spot" and **Cactus Wren**. It says that for every recording: see "What is real" below.
6. **Post to the map.** You should see "Posted". Open Map and tap **Show all**: there is a pin near you, rounded to about a block.
7. **Screen locked.** Tap **Listen**, then **Listen again**. Start a take, lock the phone, wait two minutes, unlock it and tap **Stop**. The clock should show the whole time. After the result, tap **Keep it private**.
8. **Journal.** Both Listens are there, one posted and one private. Tap **Post** on the private one, then **Post to the map**.

**To hear a take.** The app has no play button yet, and the result cannot tell you whether the sound was recorded: it is always Cactus Wren. So to check the locked take, copy the recordings to a folder called `magora-takes` in your home folder on the Mac:

```bash
rm -rf ~/magora-takes
docker cp supabase_storage_magora-field-app:/mnt ~/magora-takes
find ~/magora-takes -type f -exec mv {} {}.m4a \;
open -a "QuickTime Player" $(find ~/magora-takes -name '*.m4a' -type f)
```

Each recording opens in QuickTime Player. The locked take is the one about two minutes long. Listen to all of it: the sound should not stop part of the way. To delete the copies afterwards, run the first line again.

Send us what you find, with your iPhone model and iOS version. It goes in `docs/device-checks.md`. The full list of checks is in the plan, Task 18, Steps 2 to 6.

## What is real, and what is not

- **The birds are made up.** A stand-in on the Mac answers "Cactus Wren" to every recording. The real bird identification is not part of this.
- **Your recordings and location are real.** The app sends them only to your own Mac. Apple draws the map, so Apple's map service sees which area you look at. Nothing reaches the real Magora site.
- **There is no insight.** The sentence about the place that can appear under the birds never does in this build, and there is no error. That is deliberate: the stand-in for that service cannot be reached from the Wi-Fi.
- **The app is a test version.** Its hidden ID is `org.magora.field.local`, so that a free account never claims the real one, `org.magora.field`.

## When you have finished

**Before you leave this Wi-Fi, or when you are done for the day,** run:

```bash
cd ~/magora-field-app && supabase stop --no-backup
```

This stops the sample data and deletes it, with your recordings and locations. **Quitting Docker is not enough:** it starts the sample data again the next time it opens, on whatever Wi-Fi the Mac is then using. To use the app again, do section 2.

## Afterwards

- **The app stops opening after 7 days.** Connect the phone, and do section 2 and then section 4 again.
- **If the Mac sleeps,** the app cannot load or send anything until it wakes. Keep a laptop's lid open and plugged in. This keeps it awake until you press Control-C: `caffeinate -i`.
- **Away from the Wi-Fi** you can still record. Keep Magora open, and tap **Try again** when you are back. A take that is not sent is lost if the app closes.
- **If the Mac's Wi-Fi address changes** (another network, or sometimes after the router restarts), the app says "Check your connection" everywhere, though everything is running. Run the `--check` command from section 2. If the address is not the one from your last build, do section 4 again.
- **If the Mac or Docker restarts,** do section 2 again. Docker brings back only part of the sample data, so sending a take would fail.
- **Signed in from before.** After section 2 is run again, the account you made is gone, but the phone does not know that for up to an hour. Until then a take fails with "Not sent", and Journal can say that you have no Listens. After an hour the app asks you to sign in: do that, and make a new take, because one made before belongs to the old account. To not wait, delete Magora from the phone and do section 4 again. You may have to trust the developer again.

## If the build stops

| What you see | What to do |
|---|---|
| `STOPPED:` and a reason | Do what it says. |
| `No code signing certificates are available` | Section 3, points 1 and 2. |
| `iOS ... is not installed`, or no matching destination | Xcode > Settings > Components: install iOS. If your iPhone's iOS is newer than your Xcode, update Xcode. |
| `Failed to register bundle identifier`, or it "is not available" | Someone else has that ID. Tell us: it is a one-line change in `app.config.ts`. |
| `maximum App ID limit`, or the maximum number of apps | A free account has weekly limits. Delete other test apps from the phone, or wait up to 7 days. |
| `device is locked` | Unlock the iPhone and press Return, or do section 4 again. |
| `errSecInternalComponent` | The Mac did not get your password for the key. Do section 4 again, and choose **Always Allow**. |
| Anything else | Do section 4 once more. If it stops at the same place, send us the last 30 lines. |

## Where this comes from

Read on 2026-12-31:

- Apple: [free and paid accounts](https://developer.apple.com/help/account/basics/about-your-developer-account/) (7 days, 3 apps), [membership price](https://developer.apple.com/programs/whats-included/), [Xcode versions](https://developer.apple.com/support/xcode/), [running on a device](https://developer.apple.com/documentation/xcode/running-your-app-on-simulated-or-physical-devices), [Developer Mode](https://developer.apple.com/documentation/xcode/enabling-developer-mode-on-a-device), [local network permission](https://developer.apple.com/documentation/technotes/tn3179-understanding-local-network-privacy), [plain http to a local address](https://developer.apple.com/documentation/bundleresources/information-property-list/nsapptransportsecurity/nsallowslocalnetworking), [encryption papers](https://developer.apple.com/documentation/security/complying-with-encryption-export-regulations), [TestFlight](https://developer.apple.com/help/app-store-connect/test-a-beta-version/testflight-overview/).
- Expo: [free and paid Apple accounts](https://expo.dev/blog/apple-developer-program-explained-free-vs-paid), [pricing](https://expo.dev/pricing), [Device Hub in Xcode 27](https://expo.dev/blog/xcode-27-device-hub-expo-device-hub). The build steps were also read in the source of the Expo version this app uses.

Seen only as search summaries, because the session could not open these sites: Expo's [versions](https://docs.expo.dev/versions/latest/), [building locally](https://docs.expo.dev/guides/local-app-development/) and [internal distribution](https://docs.expo.dev/build/internal-distribution/); Docker's [networking](https://docs.docker.com/desktop/features/networking/); Apple's [Mac firewall](https://support.apple.com/guide/mac-help/mh11783/mac) and [trusting a developer](https://support.apple.com/en-us/118254), which is written for company apps.

From general knowledge, with no page read: the Homebrew commands, the certificate and `codesign` prompts, the Xcode 26 menu, how long an EAS build lasts, the disk space, and the table of build errors.
