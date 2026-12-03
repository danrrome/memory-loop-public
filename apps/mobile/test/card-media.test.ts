import test from "node:test";
import assert from "node:assert/strict";
import { validTicket } from "../src/cards/media-ticket";
const id = "122d685c-7e2a-4536-8a15-523ef311239a",
  base = "https://api.example.test/api/v1";
test("media tickets remain on the configured API, for the intended asset only", () => {
  const ticket = {
    url: base + "/media/" + id + "/content?ticket=abc.def",
    expires_at: new Date().toISOString(),
  };
  assert.equal(validTicket(ticket, base, id), true);
  for (const url of [
    ticket.url.replace("api.example.test", "tracker.test"),
    ticket.url + "&other=x",
    ticket.url.replace(id, "other"),
    ticket.url + "#fragment",
    ticket.url.replace("https://", "https://user:password@"),
  ])
    assert.equal(validTicket({ ...ticket, url }, base, id), false);
});

test("starting another clip stops the prior one; late release cannot stop replacement", async () => {
  const { AudioCoordinator } = await import("../src/cards/audio-coordinator");
  const c = new AudioCoordinator(),
    a = Symbol(),
    b = Symbol();
  let stoppedA = 0,
    stoppedB = 0;
  c.start(a, () => stoppedA++);
  c.start(b, () => stoppedB++);
  assert.equal(stoppedA, 1);
  c.stop(a);
  assert.equal(stoppedB, 0);
  c.stop(b);
  assert.equal(stoppedB, 1);
});

test("late media bytes after sign-out cannot enter a new session", async () => {
  const { AuthSessionController } =
      await import("../src/auth/session-controller"),
    { AuthenticatedClient } = await import("../src/api/authenticated-client");
  const profile = {
    id: "owner-a",
    version: 1,
    onboarding_completed: true,
    display_name: "A",
    interface_language: "en" as const,
    translation_language: "ru" as const,
    study_languages: ["en" as const],
    study_time_zone: "UTC",
  };
  const controller = new AuthSessionController(
    {
      getSession: async () => ({
        data: { session: { access_token: "synthetic-token" } },
      }),
      onAuthStateChange: () => ({
        data: { subscription: { unsubscribe() {} } },
      }),
      startAutoRefresh() {},
      stopAutoRefresh() {},
      signOut: async () => ({}),
    },
    true,
    async () => profile,
  );
  await controller.start();
  let release!: (b: ArrayBuffer) => void, waiting!: (value: void) => void;
  const pending = new Promise<void>((resolve) => (waiting = resolve));
  const api = new AuthenticatedClient(base, controller, async (input) => {
    if (String(input).endsWith("/download"))
      return Response.json({
        url: base + "/media/" + id + "/content?ticket=abc.def",
        expires_at: new Date().toISOString(),
      });
    const r = new Response(new Uint8Array([1]), {
      headers: { "content-type": "image/png" },
    });
    r.arrayBuffer = () => {
      waiting();
      return new Promise((resolve) => (release = resolve));
    };
    return r;
  });
  const download = api.download(profile.id, {
    asset_id: id,
    mime_type: "image/png",
  });
  await pending;
  controller.forgetLocalSession();
  release(new Uint8Array([1]).buffer);
  await assert.rejects(download, { code: "SESSION_CHANGED" });
});
