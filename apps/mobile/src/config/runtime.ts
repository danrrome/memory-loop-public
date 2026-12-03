export type Environment = 'development' | 'preview' | 'production';
export type RuntimeConfig = {
  environment: Environment;
  apiBaseUrl: string | null;
  supabaseUrl?: string | null;
  supabasePublishableKey?: string | null;
};

/** Проверяет публичные настройки без загрузки токенов или обращения к серверу. */
export function parseRuntimeConfig(extra: unknown): RuntimeConfig {
  if (!extra || typeof extra !== 'object') throw new Error('Invalid app configuration.');
  const value = extra as Record<string, unknown>;
  if (!['development', 'preview', 'production'].includes(String(value.environment))) {
    throw new Error('Invalid app environment.');
  }
  const environment = value.environment as Environment;
  const supabaseUrlValue = value.supabaseUrl;
  const supabaseKeyValue = value.supabasePublishableKey;
  const hasSupabaseUrl = typeof supabaseUrlValue === 'string' && supabaseUrlValue !== '';
  const hasSupabaseKey = typeof supabaseKeyValue === 'string' && supabaseKeyValue !== '';
  if (hasSupabaseUrl !== hasSupabaseKey) throw new Error('Supabase Auth configuration is incomplete.');
  let supabaseUrl: string | null = null;
  let supabasePublishableKey: string | null = null;
  if (hasSupabaseUrl && hasSupabaseKey) {
    const authUrl = new URL(supabaseUrlValue as string);
    const localAuth = /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|\[::1\])$/.test(authUrl.hostname);
    const invalidAuthProtocol = environment === 'production'
      ? authUrl.protocol !== 'https:'
      : authUrl.protocol !== 'https:' && !(authUrl.protocol === 'http:' && localAuth);
    if (authUrl.username || authUrl.password || authUrl.search || authUrl.hash ||
        !['', '/'].includes(authUrl.pathname) || invalidAuthProtocol ||
        !/^sb_publishable_[A-Za-z0-9_-]{8,}$/.test(supabaseKeyValue as string)) {
      throw new Error('Supabase Auth must use HTTPS and a public client key.');
    }
    supabaseUrl = authUrl.origin;
    supabasePublishableKey = supabaseKeyValue as string;
  }
  if (environment === 'production' && !supabaseUrl) {
    throw new Error('Supabase Auth must be configured for production.');
  }
  if (value.apiBaseUrl === null || value.apiBaseUrl === undefined || value.apiBaseUrl === '') {
    return { environment, apiBaseUrl: null, supabaseUrl, supabasePublishableKey };
  }
  if (typeof value.apiBaseUrl !== 'string') throw new Error('Invalid API address.');
  const url = new URL(value.apiBaseUrl);
  const local = /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|\[::1\])$/.test(url.hostname);
  if (url.username || url.password || url.search || url.hash ||
      (url.protocol !== 'https:' && !(environment !== 'production' && url.protocol === 'http:' && local))) {
    throw new Error('API address must use HTTPS; only local development HTTP is allowed.');
  }
  const path = url.pathname.replace(/\/+$/, '');
  if (path !== '/api/v1') throw new Error('API address must end in /api/v1.');
  return { environment, apiBaseUrl: url.origin + path, supabaseUrl, supabasePublishableKey };
}
