import test from "node:test";
import assert from "node:assert/strict";
import { saveExport } from "../src/privacy/save-export";
import type { AuthenticatedClient } from "../src/api/authenticated-client";
import { assertExportOwner } from "../src/privacy/export-owner";
test("an export finishing after an account switch cannot open the previous owner's download", async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "document");
  let downloads = 0,
    active = "owner-a";
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: {
      createElement: () => ({
        click() {
          downloads++;
        },
      }),
    },
  });
  const api = {
    receiveExport: async (
      _owner: string,
      _id: string,
      _size: number,
      write: (v: Uint8Array) => Promise<void>,
    ) => {
      await write(new Uint8Array([80, 75, 3, 4]));
      active = "owner-b";
    },
    canWrite: (owner?: string) => !owner || owner === active,
  } as unknown as AuthenticatedClient;
  try {
    await assert.rejects(
      saveExport(api, "owner-a", "11111111-1111-4111-8111-111111111111", 4),
      /Session changed/,
    );
    assert.equal(downloads, 0);
  } finally {
    if (original) Object.defineProperty(globalThis, "document", original);
    else Reflect.deleteProperty(globalThis, "document");
  }
});
test("the final sharing boundary requires the same owner, a writable session and no cancellation", () => {
  let active: string | null = "owner-a";
  const api = {
    canWrite: (owner?: string) => owner === active,
  } as unknown as AuthenticatedClient;
  assert.doesNotThrow(() => assertExportOwner(api, "owner-a"));
  active = "owner-b";
  assert.throws(() => assertExportOwner(api, "owner-a"), /Session changed/);
  active = null;
  assert.throws(() => assertExportOwner(api, "owner-a"), /Session changed/);
  active = "owner-a";
  const controller = new AbortController();
  controller.abort();
  assert.throws(
    () => assertExportOwner(api, "owner-a", controller.signal),
    /Session changed/,
  );
});
