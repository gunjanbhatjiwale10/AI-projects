import type { CapacitorConfig } from '@capacitor/cli';

const isStaging = process.env.VITE_APP_ENV === 'staging';

const config: CapacitorConfig = {
  appId:
    process.env.CAPACITOR_APP_ID ||
    (isStaging ? 'com.blocato.arcade.staging' : 'com.blocato.arcade'),
  appName: isStaging ? 'Blocato Arcade (Staging)' : 'Blocato Arcade',
  webDir: 'dist',
  backgroundColor: '#020617',
  server: {
    androidScheme: 'https',
    iosScheme: 'capacitor',
    cleartext: false,
  },
  plugins: {
    SplashScreen: {
      launchAutoHide: false,
      backgroundColor: '#020617',
      showSpinner: false,
      androidScaleType: 'CENTER_CROP',
    },
    StatusBar: {
      style: 'DARK',
      backgroundColor: '#020617',
      overlaysWebView: false,
    },
    FirebaseAuthentication: {
      skipNativeAuth: true,
      providers: ['google.com', 'apple.com'],
    },
  },
};

export default config;
