import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { AuthSessionController } from "../../src/auth/session-controller";
import { establishProductSession } from "../../src/auth/session-api";
import {
  AuthenticatedClient,
  type MutationIntent,
} from "../../src/api/authenticated-client";

export const journeyConfigured = Boolean(
  process.env.PRODUCT_ISOLATION_TEST_DATABASE_URL,
);
export const mutation = (
  method: MutationIntent["method"],
  path: string,
  body?: unknown,
): MutationIntent => ({ method, path, body, key: randomUUID() });
export async function journeyFixture() {
  const mediaRoot = await mkdtemp(join(tmpdir(), "memory-loop-journey-"));
  const { deviceServer } = await import(
    new URL(
      "../../../../test/helpers/product-device-server.mjs",
      import.meta.url,
    ).href
  );
  let server: Awaited<ReturnType<typeof deviceServer>>;
  const controllers: AuthSessionController[] = [];
  try {
    server = await deviceServer({ mediaRoot });
    const devices = [];
    for (const token of server.tokens as string[]) {
      const controller = new AuthSessionController(
        {
          getSession: async () => ({
            data: { session: { access_token: token } },
          }),
          onAuthStateChange: () => ({
            data: { subscription: { unsubscribe() {} } },
          }),
          startAutoRefresh() {},
          stopAutoRefresh() {},
          signOut: async () => ({}),
        },
        true,
        (value) =>
          establishProductSession(
            { environment: "development", apiBaseUrl: server.base },
            value,
          ),
      );
      controllers.push(controller);
      await controller.start();
      const profile = controller.snapshot().profile;
      if (!profile) throw Error("TEST_ACCOUNT_BOOTSTRAP_FAILED");
      devices.push({
        controller,
        profile,
        owner: profile.id,
        token,
        api: new AuthenticatedClient(server.base, controller),
      });
    }
    return {
      server,
      mediaRoot,
      a: devices[0],
      second: devices[1],
      b: devices[2],
      async close() {
        controllers.forEach((c) => c.stop());
        await server.close();
        await rm(mediaRoot, { recursive: true, force: true });
      },
    };
  } catch (e) {
    controllers.forEach((c) => c.stop());
    await server?.close();
    await rm(mediaRoot, { recursive: true, force: true });
    throw e;
  }
}
