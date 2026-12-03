import { Readable } from "node:stream";
import { randomUUID } from "node:crypto";
import { handleProductApi } from "../../src/product/api.mjs";
import { createProductAuthService } from "../../src/product/auth/service.mjs";
import { ProductAuthError } from "../../src/product/auth/config.mjs";
export async function apiRequest(
  f,
  method,
  path,
  { body, token = "a", headers = {}, binary, clock, noteSuggestions } = {},
) {
  const raw =
    binary ??
    (body === undefined ? Buffer.alloc(0) : Buffer.from(JSON.stringify(body)));
  const request = Readable.from(raw.length ? [raw] : []);
  request.method = method;
  request.headers = {
    ...(token ? { authorization: `Bearer ${token}` } : { authorization: "" }),
    ...(body === undefined ? {} : { "content-type": "application/json" }),
    "content-length": String(raw.length),
    "idempotency-key": randomUUID(),
    ...headers,
  };
  const response = {
    headersSent: false,
    status: null,
    headers: null,
    data: Buffer.alloc(0),
    writeHead(status, h) {
      this.status = status;
      this.headers = h;
      this.headersSent = true;
    },
    end(value) {
      this.data =
        value === undefined
          ? Buffer.alloc(0)
          : Buffer.isBuffer(value)
            ? value
            : Buffer.from(value);
    },
  };
  const auth = createProductAuthService({
    pool: f.api,
    config: {
      origin: f.issuer.replace("/auth/v1", ""),
      issuer: f.issuer,
      publishableKey: "sb_publishable_test",
      userUrl: "https://auth.example.test/user",
    },
    verifyToken: async (value) => {
      if (value === "a") return f.a.identity;
      if (value === "b") return f.b.identity;
      throw new ProductAuthError("INVALID_AUTH_TOKEN");
    },
    fetcher: async () => {
      throw Error("unexpected provider request");
    },
  });
  await handleProductApi(
    request,
    response,
    new URL(path, "https://api.example.test"),
    {
      authService: auth,
      pool: f.api,
      mediaRoot: f.mediaRoot,
      publicApiUrl: "https://api.example.test/api/v1",
      ...(clock ? { clock } : {}),
      noteSuggestions,
    },
  );
  return {
    ...response,
    json: () => JSON.parse(response.data.toString("utf8")),
  };
}
