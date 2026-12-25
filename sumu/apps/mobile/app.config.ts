import type { ExpoConfig } from 'expo/config';

/**
 * القنوات: development للتطوير، وpreview لنسخ الاختبار، وproduction للنشر.
 * النسختان الأوليان تسمحان بخادم على الشبكة المحلية بلا تشفير، ونسخة النشر HTTPS فقط.
 */
const channel = process.env['EXPO_PUBLIC_SUMU_CHANNEL'] ?? 'development';
const isRelease = channel === 'production';
const paper = '#FCFBF9';

const config: ExpoConfig = {
  name: 'سُمُوّ',
  slug: 'sumu',
  scheme: 'sumu',
  version: '0.1.0',
  orientation: 'portrait',
  icon: './assets/icon.png',
  userInterfaceStyle: 'light',
  backgroundColor: paper,
  primaryColor: '#075247',
  ios: {
    bundleIdentifier: 'app.sumu.game',
    supportsTablet: true,
    requireFullScreen: true,
    infoPlist: {
      CFBundleDevelopmentRegion: 'ar',
      CFBundleDisplayName: 'سُمُوّ',
      ITSAppUsesNonExemptEncryption: false,
      ...(isRelease ? {} : { NSAppTransportSecurity: { NSAllowsLocalNetworking: true } }),
    },
  },
  android: {
    package: 'app.sumu.game',
    versionCode: 1,
    // الرمز محفوظ في مخزن المفاتيح، ونسخة النظام الاحتياطية ما لها حاجة به.
    allowBackup: false,
    softwareKeyboardLayoutMode: 'resize',
    adaptiveIcon: {
      foregroundImage: './assets/adaptive-foreground.png',
      monochromeImage: './assets/adaptive-monochrome.png',
      backgroundColor: '#024D42',
    },
    // الإنترنت وحالة الشبكة والاهتزاز بس. الباقي تضيفه مكتبات وما نستعمله.
    permissions: ['android.permission.INTERNET', 'android.permission.VIBRATE'],
    blockedPermissions: [
      'android.permission.READ_EXTERNAL_STORAGE',
      'android.permission.WRITE_EXTERNAL_STORAGE',
      'android.permission.SYSTEM_ALERT_WINDOW',
      'android.permission.ACCESS_WIFI_STATE',
      'android.permission.USE_BIOMETRIC',
      'android.permission.USE_FINGERPRINT',
      'android.permission.RECORD_AUDIO',
      'android.permission.FOREGROUND_SERVICE',
      'android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK',
    ],
  },
  web: {
    output: 'single',
    bundler: 'metro',
    favicon: './assets/favicon.png',
    name: 'سُمُوّ',
    shortName: 'سُمُوّ',
    lang: 'ar',
    themeColor: paper,
    backgroundColor: paper,
  },
  plugins: [
    ['expo-router', { asyncRoutes: false, sitemap: false }],
    ['expo-localization', { forcesRTL: true, supportedLocales: { ios: ['ar'], android: ['ar'] } }],
    [
      'expo-splash-screen',
      {
        image: './assets/splash.png',
        imageWidth: 190,
        resizeMode: 'contain',
        backgroundColor: paper,
      },
    ],
    ['expo-secure-store', { configureAndroidBackup: false, faceIDPermission: false }],
    [
      'expo-font',
      {
        fonts: ['Regular', 'Medium', 'SemiBold', 'Bold'].map(
          (weight) => `./assets/fonts/SumuSans-${weight}.ttf`,
        ),
      },
    ],
    [
      'expo-image-picker',
      {
        photosPermission: 'نفتح ألبومك لما تختار صورة لمنشورك أو رسالتك بس.',
        cameraPermission: false,
        microphonePermission: false,
      },
    ],
    // أصوات قصيرة بس: لا تسجيل ولا تشغيل في الخلفية.
    [
      'expo-audio',
      {
        microphonePermission: false,
        recordAudioAndroid: false,
        enableBackgroundPlayback: false,
      },
    ],
    ['expo-build-properties', { android: { usesCleartextTraffic: !isRelease } }],
    'expo-system-ui',
  ],
  experiments: { typedRoutes: true },
};

export default config;
