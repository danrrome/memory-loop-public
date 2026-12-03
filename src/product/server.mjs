import { createHttpOperations } from "./operations/http.mjs";
import { assertSchemaCompatible } from "./operations/compatibility.mjs";
import { assertRuntimeRole } from "./runtime-role.mjs";
import { privacyDocument } from "./privacy/policy.mjs";
import { assertPrivacyRestoreReady } from "./privacy/ledger.mjs";
import { privacyConfig } from "./privacy/deletion.mjs";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve, extname, sep } from "node:path";
import { createProductRuntimePool } from "./runtime-role.mjs";
import { productAuthConfig } from "./auth/config.mjs";
import { createProductAuthService } from "./auth/service.mjs";
import { createClientSessionService } from "./auth/client-sessions.mjs";
import { handleProductApi } from "./api.mjs";
import { sendProductError, ProductApiError } from "./errors.mjs";
import { productOriginPolicy } from "./origins.mjs";
const root = fileURLToPath(new URL("../../public/", import.meta.url));
const mime = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ttf": "font/ttf",
};
export function createProductServer({
  pool,
  authService,
  clientSessions,
  mediaRoot,
  publicApiUrl,
  extensionOrigins = [],
  privacy,
  operations = {},
}) {
  const origin = new URL(publicApiUrl).origin,
    policy = productOriginPolicy(publicApiUrl, extensionOrigins);
  const enter = createHttpOperations(operations);
  const server = createServer({ maxHeaderSize: 16384 }, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    try {
      const url = new URL(req.url, origin),
        requestOrigin = req.headers.origin;
      policy(req, url);
      if (requestOrigin) {
        res.setHeader("Access-Control-Allow-Origin", requestOrigin);
        res.setHeader("Vary", "Origin");
        if (requestOrigin === origin)
          res.setHeader("Access-Control-Allow-Credentials", "true");
      }
      const admission = enter(req, res, url.pathname);
      if (!admission.allowed) {
        req.resume();
        res.writeHead(admission.status, {
          "Content-Type": "application/json",
          "Retry-After": String(admission.retryAfter),
        });
        res.end(
          JSON.stringify({
            error: {
              code:
                admission.code ||
                (admission.status === 429
                  ? "RATE_LIMITED"
                  : "SERVICE_UNAVAILABLE"),
            },
          }),
        );
        return;
      }
      if (req.method === "OPTIONS") {
        res.setHeader(
          "Access-Control-Allow-Methods",
          "GET,POST,PATCH,DELETE,OPTIONS",
        );
        res.setHeader(
          "Access-Control-Allow-Headers",
          "Authorization,Content-Type,Idempotency-Key,X-CSRF-Token,X-Memory-Loop-Extension,X-Memory-Loop-Account",
        );
        res.writeHead(204).end();
        return;
      }
      if (url.pathname === "/api/v1/ready") {
        if (req.method !== "GET" || url.search)
          throw new ProductApiError("NOT_FOUND");
        try {
          const ready = await assertSchemaCompatible(pool);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              ok: true,
              ...ready,
              write_mode: operations.writeMode || "normal",
            }),
          );
        } catch {
          res.writeHead(503, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false }));
        }
        return;
      }
      if (url.pathname.startsWith("/api/v1/")) {
        await handleProductApi(req, res, url, {
          pool,
          authService,
          clientSessions,
          mediaRoot,
          publicApiUrl,
          privacy,
        });
        return;
      }
      if (
        req.method !== "GET" ||
        url.search ||
        url.pathname.startsWith("/api/") ||
        url.pathname.startsWith("/media/")
      )
        throw new ProductApiError("NOT_FOUND");
      if (url.pathname === "/privacy") {
        const document = privacyDocument();
        responsePolicy(res);
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(document);
        return;
      }
      const relative = decodeURIComponent(
          url.pathname === "/"
            ? "/index.html"
            : ["/delete-account", "/account-data"].includes(url.pathname)
              ? "/account-data.html"
              : url.pathname,
        ),
        path = resolve(root, "." + relative);
      if (!path.startsWith(resolve(root) + sep))
        throw new ProductApiError("NOT_FOUND");
      if (
        relative.includes("..") ||
        relative.includes("\\") ||
        relative.includes("\0") ||
        !mime[extname(path)]
      )
        throw new ProductApiError("NOT_FOUND");
      let bytes;
      try {
        bytes = await readFile(path);
      } catch {
        throw new ProductApiError("NOT_FOUND");
      }
      if (relative === "/index.html")
        bytes = Buffer.from(
          bytes
            .toString()
            .replace('src="/app.js"', 'src="/product/bootstrap.js"')
            .replace("<body>", '<body data-product-client="true">'),
        );
      res.setHeader(
        "Content-Security-Policy",
        "default-src 'self'; script-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; frame-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
      );
      res.writeHead(200, { "Content-Type": mime[extname(path)] });
      res.end(bytes);
    } catch (e) {
      req.resume?.();
      sendProductError(res, e);
    }
  });
  server.maxConnections = 256;
  server.headersTimeout = 15000;
  server.requestTimeout = 120000;
  server.keepAliveTimeout = 5000;
  server.maxRequestsPerSocket = 100;
  return server;
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  let pool;
  try {
    pool = createProductRuntimePool();
    const config = productAuthConfig(),
      authService = createProductAuthService({ pool, config }),
      clientSessions = createClientSessionService({
        pool,
        config,
        authService,
      });
    privacyDocument();
    const roleClient = await pool.connect();
    try {
      await assertRuntimeRole(roleClient);
    } finally {
      roleClient.release();
    }
    await assertSchemaCompatible(pool);
    await assertPrivacyRestoreReady(pool, privacyConfig());
    const server = createProductServer({
      pool,
      authService,
      clientSessions,
      operations: {
        enabled: true,
        writeMode: process.env.PRODUCT_WRITE_MODE || "bootstrap",
        trustProxy: true,
        log: console.log,
      },
      mediaRoot: process.env.PRODUCT_MEDIA_ROOT,
      publicApiUrl: process.env.PRODUCT_PUBLIC_API_URL,
      extensionOrigins: (process.env.PRODUCT_EXTENSION_ORIGINS || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    });
    server.listen(
      Number(process.env.PRODUCT_PORT || 8766),
      process.env.PRODUCT_HOST || "127.0.0.1",
      () => console.log("Memory Loop product server ready."),
    );
    for (const name of ["SIGINT", "SIGTERM"])
      process.once(name, () => server.close(() => void pool.end()));
  } catch {
    console.error(
      "Product server configuration unavailable. Check database, auth, origin and session secret.",
    );
    await pool?.end();
    process.exitCode = 1;
  }
}

function responsePolicy(res) {
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; style-src 'self'; img-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  );
}
