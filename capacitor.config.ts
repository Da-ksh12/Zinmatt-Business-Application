import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'com.zinmatt.business',
  appName: 'Zinmatt',
  webDir: 'dist',
  backgroundColor: '#FAFAFA',
  android: {
    backgroundColor: '#FAFAFA',
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 400,
      backgroundColor: '#FAFAFA',
      androidScaleType: 'CENTER_INSIDE',
      showSpinner: false,
    },
    StatusBar: {
      style: 'LIGHT',
      backgroundColor: '#ffffff',
    },
  },
}

export default config
