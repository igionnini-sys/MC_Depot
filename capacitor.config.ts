import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  // Placeholder: confirm a unique, developer-owned ID before the first Play release.
  appId: 'com.finret.app',
  appName: 'AS_FInance',
  webDir: 'dist',
  android: { backgroundColor: '#f4f4f1' },
  plugins: {
    SystemBars: { insetsHandling: 'native', initialViewportFitValueHint: 'cover' },
  },
};

export default config;
