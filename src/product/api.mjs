import { rejectDeletedIdentity } from "./privacy/ledger.mjs";
import { privacyConfig } from "./privacy/deletion.mjs";
import { pipeline } from "node:stream/promises";
import { handleProductAuthApi } from "./auth/api.mjs";
import { handleClientAuth, assertClientRoute } from "./auth/client-api.mjs";
import { handlePublicResource } from "./public-resources.mjs";
import { resolveRequestUser } from "./user-context.mjs";
import { withUserTransaction } from "./user-transaction.mjs";
import { queryOnly, rejectBody, readProductJson, readUpload } from "./http.mjs";
import { findProductRoute } from "./routes.mjs";
import { runIdempotent } from "./mutations.mjs";
import { nextStudy } from "./study.mjs";
import {
  ProductApiError,
  sendProductJson,
  sendProductError,
} from "./errors.mjs";

export async function handleProductApi(
  request,
  response,
  url,
  {
    authService,
    clientSessions,
    pool,
    mediaRoot,
    publicApiUrl,
    noteSuggestions,
    privacy = privacyConfig(),
    clock = () => new Date(),
  } = {},
) {
  if (!url.pathname.startsWith("/api/v1/")) return false;
  if (await handleClientAuth(request, response, url, clientSessions))
    return true;
  if (await handlePublicResource(request, response, url)) return true;
  if (
    url.pathname === "/api/v1/health" ||
    ["/api/v1/auth/session", "/api/v1/auth/logout"].includes(url.pathname)
  ) {
    if (await handleProductAuthApi(request, response, url, authService))
      return true;
  }
  const effects = [];
  let committed = false;
  let commitUncertain = false;
  try {
    const context =
      (await clientSessions?.requestUser(request)) ||
      (await resolveRequestUser(request, authService));
    if (privacy.enabled)
      await rejectDeletedIdentity(context, privacy.ledgerRoot);
    assertClientRoute(context, request.method, url.pathname);
    const route = findProductRoute(request.method, url.pathname);
    if (!route) throw new ProductApiError("NOT_FOUND");
    queryOnly(url.searchParams, route.query || []);
    const continueReview = request.method === 'POST' && url.pathname === '/api/v1/reviews' && url.searchParams.has('next');
    if (continueReview && url.searchParams.get('next') !== 'true')
      throw new ProductApiError('INVALID_REQUEST');
    const body = route.json ? await readProductJson(request) : undefined,
      upload = route.raw ? await readUpload(request) : undefined;
    if (!route.json && !route.raw) rejectBody(request);
    const input = {
      params: route.params,
      query: url.searchParams,
      body,
      upload,
      now: clock(),
      clock,
      mediaRoot,
      publicApiUrl,
      noteSuggestions,
      privacy,
      authService,
      effects,
      key: request.headers["idempotency-key"],
    };
    const result = await withUserTransaction(
      pool,
      context,
      async (c) => {
        const action = async () => ({
          status: route.status || 200,
          body: await route.run(c, context, input),
        });
        return route.idempotent
          ? runIdempotent(
              c,
              context,
              {
                key: request.headers["idempotency-key"],
                operation: `${request.method} ${url.pathname}`,
                payload: route.payload
                  ? route.payload(input)
                  : { body: body ?? null, query: [...url.searchParams].sort() },
              },
              action,
            )
          : action();
      },
      {
        readOnly: Boolean(route.readOnly),
        exclusiveAccount: !!route.exclusiveAccount,
      },
    );
    committed = true;
    if (continueReview && !body?.typing?.give_up) {
      // A failed next-card read must never roll back or obscure an accepted answer.
      try {
        const next = await withUserTransaction(pool, context,
          c => nextStudy(c, context, { query: url.searchParams, now: clock() }),
          { readOnly: true });
        result.body = { ...result.body, next };
      } catch { /* The client can retry the queue independently of the saved review. */ }
    }
    if (route.binaryResponse) {
      response.writeHead(200, {
        "Content-Type": result.body.mime,
        "Content-Length": String(result.body.size ?? result.body.data.length),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Disposition":
          result.body.filename ||
          result.body.mime === "application/octet-stream"
            ? "attachment"
            : "inline",
      });
      if (result.body.stream) await pipeline(result.body.stream, response);
      else response.end(result.body.data);
    } else
      sendProductJson(
        response,
        result.status,
        result.status === 204 ? undefined : result.body,
      );
  } catch (error) {
    commitUncertain = !!error?.commitUncertain;
    request.resume?.();
    if (response.headersSent) response.destroy();
    else sendProductError(response, error);
  } finally {
    for (const cleanup of effects)
      if (cleanup.readOnly || (!committed && !commitUncertain))
        await cleanup().catch(() => {});
  }
  return true;
}
