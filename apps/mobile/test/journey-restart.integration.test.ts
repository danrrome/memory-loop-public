import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { readFile, writeFile, unlink, mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";
import { journeyFixture, journeyConfigured, mutation } from "./helpers/journey";
import { isDeck } from "../src/product/decks";
import { isNote } from "../src/notes/types";
import { AuthenticatedClient } from "../src/api/authenticated-client";
import { createPendingStorage } from "../src/study/pending-storage";
import { StudyController } from "../src/study/controller";

for (const lost of ["after_commit", "before_commit"] as const)
  test(
    `review survives controller/storage recreation when connection is lost ${lost}`,
    { skip: !journeyConfigured },
    async () => {
      const f = await journeyFixture();
      const controllers: StudyController[] = [];
      try {
        const deck = await f.a.api.request(
          f.a.owner,
          "/decks",
          isDeck,
          mutation("POST", "/decks", { path: "Restart", daily_new_limit: 3 }),
        );
        const note = await f.a.api.request(
          f.a.owner,
          "/notes",
          isNote,
          mutation("POST", "/notes", {
            deck_id: deck.id,
            note_type: "english_context",
            fields: {
              word: "private-restart-word",
              meaning_ru: "личный текст",
            },
          }),
        );
        // This scenario exercises manual grading; typing has a distinct action.
        await f.server.f.admin.query("UPDATE product.cards SET due=now()+interval '2 days' WHERE user_id=$1 AND note_id=$2 AND template_ord<>0",[f.a.owner,note.id]);
        const directory = join(f.mediaRoot, "pending-test-storage");
        await mkdir(directory);
        // A real file survives separate storage/controller objects. This is an
        // adapter contract test, not a claim about native Keychain/keystore hardware.
        const storage = () => {
          const path = (key: string) =>
            join(directory, createHash("sha256").update(key).digest("hex"));
          return {
            getItem: async (key: string) =>
              readFile(path(key), "utf8").catch((e: NodeJS.ErrnoException) => {
                if (e.code === "ENOENT") return null;
                throw e;
              }),
            setItem: async (key: string, value: string) => {
              await writeFile(path(key), value, { mode: 0o600 });
            },
            removeItem: async (key: string) => {
              await unlink(path(key)).catch((e: NodeJS.ErrnoException) => {
                if (e.code !== "ENOENT") throw e;
              });
            },
          };
        };
        let posts = 0,
          fail = true;
        const transport: typeof fetch = async (input, init) => {
          const review =
            init?.method === "POST" && new URL(String(input)).pathname.endsWith("/reviews");
          if (review) posts++;
          if (review && fail && lost === "before_commit") {
            fail = false;
            throw Error("request lost before network delivery");
          }
          const response = await fetch(input, init);
          if (review && fail) {
            fail = false;
            await response.arrayBuffer();
            throw Error("confirmation lost after commit");
          }
          return response;
        };
        const scope = { deck_id: deck.id, include_children: false };
        const first = new StudyController(
          f.a.owner,
          scope,
          new AuthenticatedClient(f.server.base, f.a.controller, transport),
          createPendingStorage(storage(), "restart-test"),
          randomUUID,
        );
        controllers.push(first);
        await first.start();
        first.reveal();
        await Promise.all([first.grade(3), first.grade(3)]);
        assert.equal(posts, 1);
        assert.equal(first.snapshot().status, "uncertain");
        const pending = first.snapshot().pending!;
        first.stop();
        const saved = await readFile(
          join(directory, (await readdir(directory))[0]),
          "utf8",
        );
        assert.equal(saved.includes("private-restart-word"), false);
        assert.equal(saved.includes(f.a.token), false);
        await f.a.controller.retry();
        const reopenedStore = createPendingStorage(storage(), "restart-test");
        const reopened = new StudyController(
          f.a.owner,
          scope,
          new AuthenticatedClient(f.server.base, f.a.controller, transport),
          reopenedStore,
          () => {
            throw Error("Must not mint another review ID");
          },
        );
        controllers.push(reopened);
        await reopened.start();
        assert.equal(posts, 1);
        if (lost === "before_commit") {
          assert.equal(reopened.snapshot().status, "uncertain");
          assert.deepEqual(reopened.snapshot().pending, pending);
          await reopened.send();
          assert.equal(posts, 2);
        }
        assert.equal(await reopenedStore.read(f.a.owner), null);
        assert.equal(reopened.snapshot().answered, 1);
        const rows = (
          await f.server.f.admin.query(
            "SELECT review_id FROM product.review_receipts WHERE user_id=$1",
            [f.a.owner],
          )
        ).rows;
        assert.deepEqual(
          rows.map((r: { review_id: string }) => r.review_id),
          [pending.body.review_id],
        );
        assert.equal(
          (
            await f.server.f.admin.query(
              "SELECT count(*)::int AS n FROM product.statistics_events WHERE user_id=$1",
              [f.a.owner],
            )
          ).rows[0].n,
          1,
        );
      } finally {
        controllers.forEach((c) => c.stop());
        await f.close();
      }
    },
  );
