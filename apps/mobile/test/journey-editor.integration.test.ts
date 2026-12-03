import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { journeyFixture, journeyConfigured, mutation } from "./helpers/journey";
import { isDeck } from "../src/product/decks";
import { isNote } from "../src/notes/types";
import { isProfile } from "../src/auth/session-api";
import {
  createFields,
  emptyDraft,
  editorDraft,
  editedFields,
  editableKeys,
} from "../src/notes/draft";
import { BrowserController } from "../src/notes/browser-controller";
import { isQueue } from "../src/study/types";
import { isReceipt, reviewAction } from "../src/study/review-action";
test(
  "profile, studied-note editing, literal search and move form one versioned journey",
  { skip: !journeyConfigured },
  async () => {
    const f = await journeyFixture();
    let browser: BrowserController | undefined;
    try {
      const profile = await f.a.api.request(
        f.a.owner,
        "/me",
        isProfile,
        mutation("PATCH", "/me", {
          expected_version: f.a.profile.version,
          display_name: "Journey",
          interface_language: "en",
          study_languages: ["en", "ja"],
          study_time_zone: "Asia/Tokyo",
          onboarding_completed: true,
        }),
      );
      assert.deepEqual(
        await f.second.api.request(f.second.owner, "/me", isProfile),
        profile,
      );
      const source = await f.a.api.request(
        f.a.owner,
        "/decks",
        isDeck,
        mutation("POST", "/decks", { path: "Source", daily_new_limit: 3 }),
      );
      const target = await f.a.api.request(
        f.a.owner,
        "/decks",
        isDeck,
        mutation("POST", "/decks", { path: "Target", daily_new_limit: 2 }),
      );
      const created = await f.a.api.request(
        f.a.owner,
        "/notes",
        isNote,
        mutation("POST", "/notes", {
          deck_id: source.id,
          note_type: "english_context",
          fields: createFields({
            ...emptyDraft(),
            word: "literal_100%",
            meaning_ru: "исходное значение",
            extra: "x < y & z",
          }),
        }),
      );
      await f.server.f.admin.query("UPDATE product.cards SET due=now()+interval '2 days' WHERE user_id=$1 AND note_id=$2 AND template_ord<>0",[f.a.owner,created.id]);
      const queue = await f.a.api.request(
        f.a.owner,
        `/study/next?deck_id=${source.id}`,
        isQueue,
      );
      const pending = reviewAction(
        f.a.owner,
        { deck_id: source.id, include_children: false },
        queue.card!,
        3,
        randomUUID,
      );
      await f.a.api.request(f.a.owner, "/reviews", isReceipt, {
        method: "POST",
        path: "/reviews",
        body: pending.body,
        key: pending.body.review_id,
      });
      const schedules = (
        await f.server.f.admin.query(
          "SELECT * FROM product.cards WHERE user_id=$1 ORDER BY id",
          [f.a.owner],
        )
      ).rows;
      const detail = await f.a.api.request(
          f.a.owner,
          "/notes/" + created.id,
          isNote,
        ),
        draft = editorDraft(detail);
      const fields = editedFields(
        draft,
        { ...draft, meaning_ru: "уточнённое значение" },
        editableKeys(detail.note_type),
      );
      const edited = await f.a.api.request(
        f.a.owner,
        "/notes/" + created.id,
        isNote,
        mutation("PATCH", "/notes/" + created.id, {
          expected_version: detail.version,
          fields,
        }),
      );
      assert.equal(edited.fields.extra, created.fields.extra);
      await assert.rejects(
        f.second.api.request(
          f.second.owner,
          "/notes/" + created.id,
          isNote,
          mutation("PATCH", "/notes/" + created.id, {
            expected_version: detail.version,
            fields: { word: "stale" },
          }),
        ),
        { code: "STALE_VERSION" },
      );
      const moved = await f.a.api.request(
        f.a.owner,
        "/notes/" + created.id,
        isNote,
        mutation("PATCH", "/notes/" + created.id, {
          expected_version: edited.version,
          deck_id: target.id,
        }),
      );
      assert.equal(moved.id, created.id);
      assert.equal(moved.deck_id, target.id);
      assert.deepEqual(
        (
          await f.server.f.admin.query(
            "SELECT * FROM product.cards WHERE user_id=$1 ORDER BY id",
            [f.a.owner],
          )
        ).rows,
        schedules,
      );
      browser = new BrowserController(f.second.api, f.second.owner);
      await browser.search({
        q: "literal_100%",
        deck_id: target.id,
        include_children: true,
      });
      assert.equal(browser.snapshot().error, null);
      assert.equal(browser.snapshot().page?.items.length, 4);
      assert.ok(
        browser
          .snapshot()
          .page?.items.every(
            (c) => c.note_id === created.id && c.note_version === moved.version,
          ),
      );
      await browser.search({
        q: "literal_100%",
        deck_id: source.id,
        include_children: true,
      });
      assert.equal(browser.snapshot().page?.items.length, 0);
      await assert.rejects(
        f.b.api.request(f.b.owner, "/notes/" + created.id, isNote),
        { code: "NOT_FOUND" },
      );
    } finally {
      browser?.stop();
      await f.close();
    }
  },
);
