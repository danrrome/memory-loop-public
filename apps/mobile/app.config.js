const variants = {
  development: { name: 'Memory Loop Dev', id: 'io.memoryloop.mobile.dev', scheme: 'memoryloop-dev' },
  preview: { name: 'Memory Loop Preview', id: 'io.memoryloop.mobile.preview', scheme: 'memoryloop-preview' },
  production: { name: 'Memory Loop', id: 'io.memoryloop.mobile', scheme: 'memoryloop' },
};

module.exports = ({ config }) => {
  const environment = process.env.APP_VARIANT || process.env.EXPO_PUBLIC_APP_VARIANT || 'development';
  if (process.env.EXPO_PUBLIC_APP_VARIANT && process.env.EXPO_PUBLIC_APP_VARIANT !== environment) throw new Error('App variants must match.');
  const variant = variants[environment];
  if (!variant) throw new Error('APP_VARIANT must be development, preview or production.');
  const edition = 'personal';
  const personal = true;
  const appId = variant.id + '.personal';
  const apiBaseUrl = null, supabaseUrl = null, supabasePublishableKey = null;
  const projectId = process.env.MEMORY_LOOP_EAS_PROJECT_ID;
  if (projectId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(projectId)) {
    throw new Error('Invalid EAS project identifier.');
  }
  return {
    ...config,
    name: personal ? 'Memory Loop Personal' : variant.name,
    slug: 'memory-loop-mobile',
    scheme: personal ? variant.scheme + '-personal' : variant.scheme,
    plugins: [...(config.plugins || []), './plugins/with-personal-documents', './plugins/with-personal-storage', './plugins/with-brand-background', ['./plugins/with-release-signing', { required: environment === 'production' }], 'expo-font', 'expo-router', 'expo-secure-store', ['expo-audio',{microphonePermission:false,recordAudioAndroid:false,enableBackgroundPlayback:false,enableBackgroundRecording:false}],
      ['expo-build-properties', { android: { usesCleartextTraffic: environment !== 'production' } }]],
    ios: { ...config.ios, bundleIdentifier: appId, supportsTablet: false, deploymentTarget: '16.4',
      infoPlist: { ...(config.ios?.infoPlist || {}), NSAppTransportSecurity: {
        NSAllowsArbitraryLoads: false, NSAllowsLocalNetworking: environment !== 'production',
      } } },
    android: { ...config.android, package: appId, softwareKeyboardLayoutMode: 'resize',
      allowBackup: false,
      blockedPermissions: ['android.permission.RECORD_AUDIO', 'android.permission.READ_EXTERNAL_STORAGE', 'android.permission.WRITE_EXTERNAL_STORAGE',
        'android.permission.SYSTEM_ALERT_WINDOW', 'android.permission.VIBRATE'] },
    // Personal uses no hosted account settings. Provider credentials are never app configuration.
    extra: { ...config.extra, edition, environment, apiBaseUrl, supabaseUrl, supabasePublishableKey,
      ...(projectId ? { eas: { projectId } } : {}) },
  };
};
