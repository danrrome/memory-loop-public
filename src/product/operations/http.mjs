import { randomUUID } from "node:crypto";
export function routeClass(path) {
  const match =
    /^\/api\/v1\/(auth|account|decks|notes|cards|study|reviews|statistics|media|jobs|imports|starter-packs|health|ready|captures|generation-usage|batches)(?:\/|$)/.exec(
      path,
    );
  return match?.[1] || "static-or-unknown";
}
export function createHttpOperations({
  enabled = false,
  writeMode = "normal",
  trustProxy = false,
  generalPerMinute = null,
  authPerMinute = 12,
  maxActive = 40,
  maxTransfers = 4,
  maxBuckets = 10000,
  clock = Date.now,
  log = () => {},
} = {}) {
  const buckets = new Map();
  const requestLimit = generalPerMinute ?? (writeMode === "owner" ? 480 : 240);
  let active = 0,
    transfers = 0,
    lastPrune = 0;
  return function enter(req, res, path) {
    const start = clock(),
      route = routeClass(path),
      id = randomUUID();
    const transfer =
      (req.method === "POST" && path === "/api/v1/media") ||
      /\/media\/[^/]+\/content$/.test(path) ||
      /\/account\/exports\/[^/]+\/content$/.test(path);
    let accepted = false,
      finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      if (accepted) {
        active--;
        if (transfer) transfers--;
      }
      if (enabled)
        log(
          JSON.stringify({
            event: "http",
            request_id: id,
            route,
            method: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"].includes(
              req.method,
            )
              ? req.method
              : "OTHER",
            status: res.statusCode || 500,
            duration_ms: Math.max(0, clock() - start),
          }),
        );
    };
    res.once("finish", finish);
    res.once("close", finish);
    if (!["normal", "owner", "bootstrap", "frozen"].includes(writeMode))
      return {
        allowed: false,
        status: 503,
        retryAfter: 60,
        code: "WRITE_PAUSED",
      };
    if (
      !["GET", "HEAD", "OPTIONS"].includes(req.method) &&
      !["normal","owner"].includes(writeMode) &&
      !(writeMode === "bootstrap" && route === "auth")
    )
      return {
        allowed: false,
        status: 503,
        retryAfter: 60,
        code: "WRITE_PAUSED",
      };
    if (!enabled) return { allowed: true };
    if (start - lastPrune >= 60000) {
      for (const [key, b] of buckets)
        if (start - b.start >= 60000) buckets.delete(key);
      lastPrune = start;
    }
    let ip = req.socket?.remoteAddress || "unknown";
    // Only a loopback peer may supply the single IP overwritten by our Caddy config.
    if (trustProxy && ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(ip)) {
      const forwarded = req.headers["x-forwarded-for"];
      if (
        typeof forwarded === "string" &&
        /^[a-fA-F0-9:.]{3,64}$/.test(forwarded)
      )
        ip = forwarded;
    }
    const limited = route === "auth" && req.method !== "GET",
      key = (limited ? "auth:" : "all:") + ip;
    let bucket = buckets.get(key);
    if (!bucket || start - bucket.start >= 60000) {
      if (!bucket && buckets.size >= maxBuckets)
        return { allowed: false, status: 503, retryAfter: 60 };
      bucket = { start, count: 0 };
      buckets.set(key, bucket);
    }
    bucket.count++;
    if (bucket.count > (limited ? authPerMinute : requestLimit))
      return {
        allowed: false,
        status: 429,
        retryAfter: Math.max(
          1,
          Math.ceil((60000 - (start - bucket.start)) / 1000),
        ),
      };
    if (active >= maxActive || (transfer && transfers >= maxTransfers))
      return { allowed: false, status: 503, retryAfter: 5 };
    active++;
    if (transfer) transfers++;
    accepted = true;
    return { allowed: true };
  };
}
