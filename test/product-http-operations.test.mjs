import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import {
  createHttpOperations,
  routeClass,
} from "../src/product/operations/http.mjs";
function request(ip = "127.0.0.1") {
  return {
    method: "POST",
    headers: { "x-forwarded-for": ip, authorization: "Bearer private-token" },
    socket: { remoteAddress: "127.0.0.1" },
  };
}
function response() {
  const r = new EventEmitter();
  r.statusCode = 200;
  return r;
}
test("HTTP limits bound attempts and active work without logging words tokens IPs or IDs", () => {
  let now = 1000;
  const logs = [],
    enter = createHttpOperations({
      enabled: true,
      trustProxy: true,
      authPerMinute: 2,
      generalPerMinute: 4,
      maxActive: 1,
      clock: () => now,
      log: (s) => logs.push(s),
    });
  const r = response();
  assert.ok(
    enter(request(), r, "/api/v1/auth/web/login?word=private-word").allowed,
  );
  assert.equal(
    enter(request("1.2.3.4"), response(), "/api/v1/notes/private-id").status,
    503,
  );
  r.emit("finish");
  r.emit("close");
  assert.equal(logs.length, 1);
  assert.doesNotMatch(logs[0], /private-word|private-token|127\.0|private-id/);
  const second = response();
  assert.ok(enter(request(), second, "/api/v1/auth/web/login").allowed);
  second.emit("finish");
  assert.equal(
    enter(request(), response(), "/api/v1/auth/web/login").status,
    429,
  );
  now += 60001;
  assert.ok(enter(request(), response(), "/api/v1/auth/web/login").allowed);
  assert.equal(routeClass("/api/v1/notes/123"), "notes");
  assert.equal(routeClass("/api/v1/private-secret"), "static-or-unknown");
});
test("untrusted forwarded addresses cannot bypass an origin IP bucket", () => {
  const enter = createHttpOperations({
    enabled: true,
    trustProxy: true,
    generalPerMinute: 1,
  });
  const a = request("1.2.3.4");
  a.socket.remoteAddress = "198.51.100.1";
  a.method = "GET";
  const b = request("9.8.7.6");
  b.socket.remoteAddress = a.socket.remoteAddress;
  b.method = "GET";
  const r = response();
  assert.ok(enter(a, r, "/api/v1/notes").allowed);
  r.emit("finish");
  assert.equal(enter(b, response(), "/api/v1/notes").status, 429);
});
import { once } from "node:events";
import { createProductServer } from "../src/product/server.mjs";
test("real HTTP readiness and rate-limit responses expose no collection data and retain CORS", async () => {
  const logs = [],
    origin = "http://127.0.0.1:8766";
  const server = createProductServer({
    pool: {
      query: async () => ({
        rows: [
          {
            schema_version: 31,
            api_major: 1,
            min_client_api: 1,
            max_client_api: 1,
          },
        ],
      }),
    },
    publicApiUrl: origin + "/api/v1",
    operations: {
      enabled: true,
      generalPerMinute: 1,
      log: (s) => logs.push(s),
    },
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const first = await fetch(base + "/api/v1/ready", {
      headers: { Origin: origin },
    });
    assert.equal(first.status, 200);
    assert.equal((await first.json()).api_major, 1);
    const limited = await fetch(base + "/api/v1/notes?word=private-term", {
      headers: { Origin: origin, Authorization: "Bearer private-secret" },
    });
    assert.equal(limited.status, 429);
    assert.equal(limited.headers.get("Access-Control-Allow-Origin"), origin);
    assert.ok(limited.headers.get("Retry-After"));
    assert.doesNotMatch(logs.join("\n"), /private-term|private-secret|127\.0/);
  } finally {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  }
});
test("large file transfers have a smaller independent concurrency limit", () => {
  const enter = createHttpOperations({
    enabled: true,
    maxTransfers: 1,
    maxActive: 5,
  });
  const a = response(),
    b = response();
  assert.ok(enter(request(), a, "/api/v1/media").allowed);
  assert.equal(enter(request(), b, "/api/v1/media").status, 503);
  const small = response();
  assert.ok(enter(request(), small, "/api/v1/notes").allowed);
  a.emit("finish");
  assert.ok(enter(request(), response(), "/api/v1/media").allowed);
  small.emit("finish");
});
test("bootstrap allows owner sign-in but blocks collection writes; frozen mode blocks all writes", () => {
  const bootstrap = createHttpOperations({ writeMode: "bootstrap" }),
    frozen = createHttpOperations({ writeMode: "frozen" });
  assert.ok(bootstrap(request(), response(), "/api/v1/auth/web/login").allowed);
  assert.equal(
    bootstrap(
      request(),
      response(),
      "/api/v1/starter-packs/english-everyday/install",
    ).code,
    "WRITE_PAUSED",
  );
  const read = request();
  read.method = "GET";
  assert.ok(bootstrap(read, response(), "/api/v1/me").allowed);
  assert.equal(
    frozen(request(), response(), "/api/v1/auth/session").code,
    "WRITE_PAUSED",
  );
  assert.ok(frozen(read, response(), "/api/v1/ready").allowed);
});

test("closed owner mode accommodates100 upload/register pairs plus gallery polling while retaining bounded limits", () => {
  const enter = createHttpOperations({
    enabled: true,
    writeMode: "owner",
    clock: () => 1000,
  });
  for (let i = 0; i < 480; i++) {
    const r = response(),
      req = request();
    req.method = i < 200 ? "POST" : "GET";
    const path =
      i < 200
        ? i % 2
          ? "/api/v1/batches/batch/images"
          : "/api/v1/media"
        : "/api/v1/batches/batch";
    assert.equal(enter(req, r, path).allowed, true);
    r.emit("finish");
  }
  assert.equal(
    enter(request(), response(), "/api/v1/batches/batch").status,
    429,
  );
  for (let i = 0; i < 12; i++) {
    const r = response();
    assert.equal(enter(request(), r, "/api/v1/auth/session").allowed, true);
    r.emit("finish");
  }
  assert.equal(
    enter(request(), response(), "/api/v1/auth/session").status,
    429,
  );
  const normal = createHttpOperations({
    enabled: true,
    writeMode: "normal",
    clock: () => 1000,
  });
  for (let i = 0; i < 240; i++) {
    const r = response();
    assert.equal(normal(request(), r, "/api/v1/jobs").allowed, true);
    r.emit("finish");
  }
  assert.equal(normal(request(), response(), "/api/v1/jobs").status, 429);
});
