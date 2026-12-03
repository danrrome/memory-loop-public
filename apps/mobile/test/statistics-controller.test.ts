import test from "node:test";
import assert from "node:assert/strict";
import { StatisticsController } from "../src/statistics/controller";
import type { AuthenticatedClient } from "../src/api/authenticated-client";
import { statisticsFixture } from "./helpers/statistics";
const filter = { period: "7" as const, deck_id: "", include_children: true };
test("statistics aborts an older period and does not publish its late data", async () => {
  const requests: Array<{
      signal: AbortSignal;
      resolve: (v: unknown) => void;
    }> = [],
    api = {
      request: (
        _o: string,
        _p: string,
        _v: unknown,
        _i: unknown,
        options: { signal: AbortSignal },
      ) =>
        new Promise((resolve) =>
          requests.push({ signal: options.signal, resolve }),
        ),
    } as unknown as AuthenticatedClient;
  const c = new StatisticsController(api, "a"),
    old = c.refresh(filter),
    latest = c.refresh({ ...filter, period: "30" });
  assert.equal(requests[0].signal.aborted, true);
  assert.equal(c.snapshot().data, null);
  requests[1].resolve(await statisticsFixture("30"));
  await latest;
  requests[0].resolve(await statisticsFixture("7"));
  await old;
  assert.equal(c.snapshot().data?.range.period, "30");
});
test("wrong scopes and network failures remain errors, while a later successful retry may be empty", async () => {
  let calls = 0;
  const s = await statisticsFixture(),
    api = {
      request: async () => {
        if (++calls === 1) return { ...s, scope: { ...s.scope, deckId: "99" } };
        if (calls === 2) throw Error("network");
        return s;
      },
    } as unknown as AuthenticatedClient,
    c = new StatisticsController(api, "a");
  await c.refresh(filter);
  assert.equal(c.snapshot().error, "INVALID_RESPONSE");
  assert.equal(c.snapshot().data, null);
  await c.refresh(filter);
  assert.equal(c.snapshot().data, null);
  await c.refresh(filter);
  assert.equal(c.snapshot().data?.today.answers, 0);
  assert.equal(c.snapshot().error, null);
});
