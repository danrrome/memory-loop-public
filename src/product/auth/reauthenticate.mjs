import { ProductApiError } from "../errors.mjs";
// Authenticated endpoint; count failures before external I/O, never keep passwords.
export function passwordReverification(config, verify, fetcher = fetch) {
  const attempts = new Map();
  return async (u, email, password) => {
    if (
      typeof email !== "string" ||
      email.length > 254 ||
      !email.includes("@") ||
      typeof password !== "string" ||
      password.length < 1 ||
      password.length > 128
    )
      throw new ProductApiError("INVALID_REQUEST");
    const now = Date.now();
    for (const [key, value] of attempts)
      if (value.until <= now) attempts.delete(key);
    const rate = attempts.get(u.userId) || {
      count: 0,
      until: now + 15 * 60000,
    };
    if (rate.count >= 5 || attempts.size > 10000)
      throw new ProductApiError("RATE_LIMITED");
    rate.count++;
    attempts.set(u.userId, rate);
    let response;
    try {
      response = await fetcher(
        config.origin + "/auth/v1/token?grant_type=password",
        {
          method: "POST",
          redirect: "error",
          headers: {
            apikey: config.publishableKey,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ email, password }),
          signal: AbortSignal.timeout(10000),
        },
      );
    } catch {
      throw new ProductApiError("AUTH_PROVIDER_UNAVAILABLE");
    }
    if (!response.ok) throw new ProductApiError("REAUTHENTICATION_REQUIRED");
    const raw = await response.text();
    if (raw.length > 65536)
      throw new ProductApiError("REAUTHENTICATION_REQUIRED");
    let token;
    try {
      token = JSON.parse(raw).access_token;
    } catch {}
    if (typeof token !== "string")
      throw new ProductApiError("REAUTHENTICATION_REQUIRED");
    const identity = await verify(token);
    if (identity.issuer !== u.issuer || identity.subject !== u.subject)
      throw new ProductApiError("REAUTHENTICATION_REQUIRED");
    // The temporary password-check session is not retained by Memory Loop.
    await fetcher(config.origin + "/auth/v1/logout?scope=local", {
      method: "POST",
      headers: {
        apikey: config.publishableKey,
        Authorization: "Bearer " + token,
      },
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    }).catch(() => {});
  };
}
