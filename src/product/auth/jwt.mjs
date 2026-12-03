import {
  createRemoteJWKSet,
  customFetch,
  decodeJwt,
  decodeProtectedHeader,
  jwtVerify,
} from "jose";
import { ProductAuthError } from "./config.mjs";

const asymmetricAlgorithms = ["ES256", "EdDSA", "RS256"];
const MAX_TOKEN_BYTES = 16_384;
const AUTH_TIMEOUT_MS = 5_000;

function validClaims(claims, config, nowSeconds, toleranceSeconds = 0) {
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (claims.iss !== config.issuer || !audiences.includes(config.audience) ||
      typeof claims.sub !== "string" || !claims.sub ||
      typeof claims.session_id !== "string" || !claims.session_id ||
      !Number.isFinite(claims.exp) || claims.exp <= nowSeconds - toleranceSeconds ||
      (claims.nbf !== undefined && (!Number.isFinite(claims.nbf) || claims.nbf > nowSeconds + toleranceSeconds)) ||
      claims.role !== "authenticated" || claims.is_anonymous === true) {
    throw new ProductAuthError("INVALID_AUTH_TOKEN");
  }
  return {
    issuer: claims.iss,
    subject: claims.sub,
    sessionId: claims.session_id,
    expiresAt: new Date(claims.exp * 1000).toISOString(),
    email: typeof claims.email === "string" ? claims.email : null,
  };
}

async function requestSupabaseUser(token, config, fetcher) {
  let response;
  try {
    response = await fetcher(config.userUrl, {
      method: "GET",
      headers: {
        Accept: "application/json",
        apikey: config.publishableKey,
        Authorization: `Bearer ${token}`,
      },
      signal: AbortSignal.timeout(AUTH_TIMEOUT_MS),
      redirect: "error",
    });
  } catch {
    throw new ProductAuthError("AUTH_PROVIDER_UNAVAILABLE");
  }
  if (response.status >= 500) throw new ProductAuthError("AUTH_PROVIDER_UNAVAILABLE");
  if (!response.ok) throw new ProductAuthError("INVALID_AUTH_TOKEN");
  let user;
  try { user = await response.json(); } catch { throw new ProductAuthError("INVALID_AUTH_TOKEN"); }
  return user;
}

export async function fetchConfirmedSupabaseUser(token, identity, config, { fetcher = fetch } = {}) {
  const user = await requestSupabaseUser(token, config, fetcher);
  if (!user || user.id !== identity.subject || user.is_anonymous === true) {
    throw new ProductAuthError("INVALID_AUTH_TOKEN");
  }
  const confirmedAt = user.email_confirmed_at || user.confirmed_at;
  if (typeof confirmedAt !== "string" || !Number.isFinite(Date.parse(confirmedAt))) {
    throw new ProductAuthError("EMAIL_NOT_CONFIRMED");
  }
  if (typeof user.email !== "string" || !user.email.includes("@")) {
    throw new ProductAuthError("INVALID_AUTH_TOKEN");
  }
  return {
    email: typeof user.email === "string" ? user.email : null,
    emailConfirmedAt: new Date(confirmedAt).toISOString(),
  };
}

/** Verify Supabase JWTs using asymmetric JWKS; legacy HS256 is delegated to Auth's /user endpoint. */
export function createSupabaseTokenVerifier(config, { fetcher = fetch, now = () => Date.now() } = {}) {
  const jwks = createRemoteJWKSet(new URL(config.jwksUrl), {
    timeoutDuration: AUTH_TIMEOUT_MS,
    cacheMaxAge: 10 * 60 * 1000,
    [customFetch]: (url, options) => fetcher(url, options),
  });

  return async function verifySupabaseAccessToken(token) {
    if (typeof token !== "string" || token.length < 20 || Buffer.byteLength(token, "utf8") > MAX_TOKEN_BYTES) {
      throw new ProductAuthError("INVALID_AUTH_TOKEN");
    }
    let header;
    try { header = decodeProtectedHeader(token); } catch { throw new ProductAuthError("INVALID_AUTH_TOKEN"); }
    const nowSeconds = Math.floor(now() / 1000);
    if (header.alg === "HS256") {
      let claims;
      try { claims = decodeJwt(token); } catch { throw new ProductAuthError("INVALID_AUTH_TOKEN"); }
      const identity = validClaims(claims, config, nowSeconds);
      const user = await requestSupabaseUser(token, config, fetcher);
      if (!user || user.id !== identity.subject) throw new ProductAuthError("INVALID_AUTH_TOKEN");
      return identity;
    }
    if (!asymmetricAlgorithms.includes(header.alg)) throw new ProductAuthError("INVALID_AUTH_TOKEN");
    let payload;
    try {
      ({ payload } = await jwtVerify(token, jwks, {
        issuer: config.issuer,
        audience: config.audience,
        algorithms: asymmetricAlgorithms,
        clockTolerance: 5,
        currentDate: new Date(now()),
      }));
    } catch {
      throw new ProductAuthError("INVALID_AUTH_TOKEN");
    }
    return validClaims(payload, config, nowSeconds, 5);
  };
}
