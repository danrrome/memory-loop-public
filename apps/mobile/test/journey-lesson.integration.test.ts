import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { journeyFixture, journeyConfigured, mutation } from "./helpers/journey";
import { isDeck } from "../src/product/decks";
import { isNote } from "../src/notes/types";
import { StudyController } from "../src/study/controller";
import type { StudyCard } from "../src/study/types";
import { memoryPendingStore } from "../src/study/review-action";
test(
  "one signed-in lesson grades all six presentation types without affecting another owner",
  { skip: !journeyConfigured },
  async () => {
    const f = await journeyFixture();
    let lesson: StudyController | undefined;
    try {
      const deck = await f.a.api.request(
        f.a.owner,
        "/decks",
        isDeck,
        mutation("POST", "/decks", { path: "Lesson", daily_new_limit: 10 }),
      );
      for (let ord = 0; ord < 4; ord++) {
        const word = `lesson-answer-${ord}`;
        const note = await f.a.api.request(
          f.a.owner,
          "/notes",
          isNote,
          mutation("POST", "/notes", {
            deck_id: deck.id,
            note_type: "english_context",
            fields: {
              word,
              sentence: `This is <b>${word}</b>.`,
              meaning_ru: "учебное слово",
              meaning_en: "An example for the complete learning journey.",
              HintEN: "An example for the complete learning journey.",
            },
          }),
        );
        // Seed different due dates so each separate note supplies one selected type.
        await f.server.f.admin.query(
          "UPDATE product.cards SET due=now()+interval '2 days' WHERE user_id=$1 AND note_id=$2 AND template_ord<>$3",
          [f.a.owner, note.id, ord],
        );
      }
      for (const [note_type, fields] of [
        [
          "japanese_kiku",
          {
            Expression: "猫",
            ExpressionReading: "ねこ",
            ExpressionFurigana: "猫[ねこ]",
            MainDefinition: "кошка",
            Sentence: "猫がいます。",
            SentenceFurigana: "猫[ねこ]がいます。",
          },
        ],
        [
          "japanese_kana",
          {
            word: "あ",
            transcription: "a",
            meaning_ru: "хирагана а",
            ScriptTitle: "Hiragana",
            Question: "Прочитайте знак",
          },
        ],
      ] as const)
        await f.a.api.request(
          f.a.owner,
          "/notes",
          isNote,
          mutation("POST", "/notes", { deck_id: deck.id, note_type, fields }),
        );
      lesson = new StudyController(
        f.a.owner,
        { deck_id: deck.id, include_children: false },
        f.a.api,
        memoryPendingStore(),
        randomUUID,
      );
      await lesson.start();
      const types = new Set<string>();
      for (let index = 0; index < 6; index++) {
        assert.equal(lesson.snapshot().status, "front");
        const card: StudyCard = lesson.snapshot().queue!.card!;
        types.add(card.template_key);
        assert.deepEqual(
          card.grade_options.map((g) => g.rating),
          [1, 3, 4],
        );
        if (card.template_key === "english_cloze")
          assert.equal(
            JSON.stringify(card.presentation.front).includes("lesson-answer"),
            false,
          );
        await lesson.grade(3);
        assert.equal(lesson.snapshot().answered, index);
        assert.ok(card.presentation.back.blocks.length);
        if (card.template_key === 'english_typing') {
          await lesson.gradeTyping(card.presentation.typing!.answer,false);
        } else {
          lesson.reveal();
          assert.equal(lesson.snapshot().status, "back");
          await lesson.grade(3);
        }
        assert.equal(lesson.snapshot().answered, index + 1);
      }
      assert.deepEqual([...types].sort(), [
        "english_cloze",
        "english_recognition",
        "english_reverse",
        "english_typing",
        "japanese_mining",
        "kana_reading",
      ]);
      assert.equal(lesson.snapshot().status, "complete");
      assert.equal(
        (
          await f.server.f.admin.query(
            "SELECT count(*)::int AS n FROM product.statistics_events WHERE user_id=$1",
            [f.a.owner],
          )
        ).rows[0].n,
        6,
      );
      assert.equal(
        (
          await f.server.f.admin.query(
            "SELECT count(*)::int AS n FROM product.statistics_events WHERE user_id=$1",
            [f.b.owner],
          )
        ).rows[0].n,
        0,
      );
      assert.equal(
        (
          await f.server.f.admin.query(
            "SELECT count(*)::int AS n FROM product.cards WHERE user_id=$1 AND reps=1",
            [f.a.owner],
          )
        ).rows[0].n,
        6,
      );
    } finally {
      lesson?.stop();
      await f.close();
    }
  },
);
