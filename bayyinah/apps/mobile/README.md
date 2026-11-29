# BAYYINAH mobile (Flutter)

Android + iOS client for the BAYYINAH API: sign-in (with TOTP when enabled),
text / link / audio / image / video checks, live progress, results with the five
separate measures, history, Trust Circle (invite codes, challenge codes), AR/EN
with RTL, light/dark, token in Keychain / Android Keystore.

```bash
flutter pub get && flutter analyze && flutter test
flutter run --dart-define=BAYYINAH_API_URL=http://10.0.2.2:8000   # Android emulator → host API
flutter build apk --release                                         # Android (debug-key signed, for testing)
flutter build ios --release --no-codesign                           # iOS (macOS + Xcode only)
```

CI (`.github/workflows/bayyinah-mobile.yml`) builds the APK and an **unsigned**
IPA on every push. To install on an iPhone the IPA must be signed with your own
Apple Developer team (Xcode → Runner → Signing & Capabilities), see
`docs/DEPLOYMENT_GUIDE.md`. Nothing has been published to the App Store or Google Play.

Not in this version: in-app voice recording and the OS share sheet (use the web app
for recording with consent); the app cannot listen to phone, WhatsApp or FaceTime calls.
