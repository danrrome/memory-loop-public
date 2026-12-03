export class ProductAuthError extends Error {
  constructor(code = "AUTH_ERROR") {
    super("Authentication could not be completed.");
    this.name = "ProductAuthError";
    this.code = /^[A-Z0-9_]{1,40}$/.test(String(code)) ? String(code) : "AUTH_ERROR";
  }
}

function isLocalHost(hostname) {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

// A closed installation must bind to a signed provider subject, never a client
// supplied email or a cosmetic flag in the mobile application.
export function productReleaseConfig(env = process.env) {
  const audience = env.PRODUCT_RELEASE_AUDIENCE || "public";
  if (audience !== "public" && audience !== "owner_test")
    throw new ProductAuthError("INVALID_RELEASE_CONFIG");
  if (env.PRODUCT_WRITE_MODE === 'owner' && (audience !== 'owner_test' || env.PRODUCT_ACCOUNT_DELETION_ENABLED !== 'false'))
    throw new ProductAuthError("INVALID_RELEASE_CONFIG");
  const ownerSubject = env.PRODUCT_OWNER_AUTH_SUBJECT || "";
  if (audience === "owner_test" &&
      !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(ownerSubject))
    throw new ProductAuthError("INVALID_RELEASE_CONFIG");
  return Object.freeze({ audience, ownerSubject: audience === "owner_test" ? ownerSubject : null });
}

export function productAuthConfig(env = process.env, { allowLocalHttp = false } = {}) {
  if (!env.SUPABASE_URL || !env.SUPABASE_PUBLISHABLE_KEY) {
    throw new ProductAuthError("AUTH_NOT_CONFIGURED");
  }
  let url;
  try { url = new URL(env.SUPABASE_URL); } catch { throw new ProductAuthError("INVALID_AUTH_CONFIG"); }
  const localHttp = allowLocalHttp && url.protocol === "http:" && isLocalHost(url.hostname);
  if ((url.protocol !== "https:" && !localHttp) || url.username || url.password || url.search || url.hash ||
      !["", "/"].includes(url.pathname) || !/^sb_publishable_[A-Za-z0-9_-]{8,}$/.test(env.SUPABASE_PUBLISHABLE_KEY)) {
    throw new ProductAuthError("INVALID_AUTH_CONFIG");
  }
  const origin = url.origin;
  return Object.freeze({
    origin,
    issuer: `${origin}/auth/v1`,
    jwksUrl: `${origin}/auth/v1/.well-known/jwks.json`,
    userUrl: `${origin}/auth/v1/user`,
    publishableKey: env.SUPABASE_PUBLISHABLE_KEY,
    audience: "authenticated",
  });
}
