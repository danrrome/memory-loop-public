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
  const edition = process.env.APP_EDITION || 'service';
  if (!['personal', 'service'].includes(edition)) throw new Error('APP_EDITION must be personal or service.');
  const personal = edition === 'personal';
  const appId = personal ? variant.id + '.personal' : variant.id;
  const apiBaseUrl = personal ? null : process.env.EXPO_PUBLIC_API_URL || null;
  const supabaseUrl = personal ? null : process.env.EXPO_PUBLIC_SUPABASE_URL || null;
  const supabasePublishableKey = personal ? null : process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY || null;
  if (Boolean(supabaseUrl) !== Boolean(supabasePublishableKey)) {
    throw new Error('Supabase URL and publishable key must be configured together.');
  }
  if (supabaseUrl) {
    const url = new URL(supabaseUrl);
    const local = /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|\[::1\])$/.test(url.hostname);
    const invalidProtocol = environment === 'production'
      ? url.protocol !== 'https:'
      : url.protocol !== 'https:' && !(url.protocol === 'http:' && local);
    if (url.username || url.password || url.search || url.hash || !['', '/'].includes(url.pathname) ||
        invalidProtocol || !/^sb_publishable_[A-Za-z0-9_-]{8,}$/.test(supabasePublishableKey)) {
      throw new Error('Supabase Auth configuration must use a clean URL and a publishable key.');
    }
  }
  if (environment === 'production' && !personal) {
    if (!apiBaseUrl) throw new Error('EXPO_PUBLIC_API_URL is required for a production build.');
    if (!supabaseUrl) throw new Error('EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY are required for a production build.');
    const url = new URL(apiBaseUrl);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
        url.pathname.replace(/\/+$/, '') !== '/api/v1') {
      throw new Error('Production API configuration must be a clean HTTPS /api/v1 address.');
    }
  }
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
    // Только публичный адрес. Ключи и токены не являются конфигурацией приложения.
    extra: { ...config.extra, edition, environment, apiBaseUrl, supabaseUrl, supabasePublishableKey,
      ...(projectId ? { eas: { projectId } } : {}) },
  };
};
