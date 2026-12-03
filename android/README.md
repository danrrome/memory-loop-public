# Memory Loop for Android

A minimal online Java/WebView client for Android 6.0 or newer. Requires Android SDK 35 and JDK 17; the Gradle Wrapper is included. The app accesses your server database over HTTPS.

Set the server address at build time:

```sh
./gradlew :app:assembleDebug -PmemoryLoopServerUrl=https://study.example.org/
```

Alternatively, create `android/config.local.properties`, which is excluded from Git:

```properties
memoryLoopServerUrl=https://study.example.org/
memoryLoopApplicationId=io.memoryloop.app
```

`-P` values override the local file. The source uses the neutral `io.memoryloop.app` namespace. Without your own address, the build uses `https://example.invalid/` and does not connect to an existing server.

Credentials are requested on the device; Android Keystore protects the stored password. Cloud backup of app data is disabled. This client does not store cards for offline study.

Debug output is in `app/build/outputs/apk/debug/`. The current release profile also uses a debug signature for private testing. Configure your own release signature before distribution; keep credentials and the keystore outside Git. To update an installed personal build, retain its applicationId and signing certificate. Both may differ from the neutral example.

In 1.1.0, the system image picker supports up to 100 files through `ACTION_OPEN_DOCUMENT`. It accepts user-selected `content` URIs with `image/*` MIME types and does not require broad gallery access. This remains the earlier personal WebView client. The React Native + Expo product client is separate under `apps/mobile`; installing the Android package alone does not create an account.
