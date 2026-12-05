import type { CapacitorConfig } from '@capacitor/cli';

/**
 * iOS app shell (Capacitor). The web assets are the static export in `out/`
 * (`npm run build:device`); the engines and datasets run inside the app — no server.
 * See docs/IOS.md.
 */
const config: CapacitorConfig = {
  appId: 'app.zill.research',
  appName: 'ظِلّ',
  webDir: 'out',
  backgroundColor: '#F4F0E6',
  ios: {
    // Safe areas are handled in CSS (viewport-fit=cover + env(safe-area-inset-*)).
    contentInset: 'never',
    backgroundColor: '#F4F0E6',
    // Links to other sites (e.g. OpenStreetMap credits) open outside the app.
    limitsNavigationsToAppBoundDomains: false,
  },
};

export default config;
