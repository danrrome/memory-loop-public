import { reviewedFixture } from './helpers/reviewed-vocabulary.mjs';
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { applyRating, fsrsCardToRow } from "../src/scheduler.mjs";

const temporaryDirectory = mkdtempSync(resolve(tmpdir(), "english-srs-test-db-"));
process.env.SRS_DATA_DIR = temporaryDirectory;
const database = await import(`../src/database.mjs?test=${Date.now()}`);
// Тесты сроков/лимитов получают детерминированный порядок. Само перемешивание
// проверяется отдельно с реальным SQLite RANDOM(), без этой подмены.
database.db.function("random",()=>0);

test.after(() => {
  database.db.close();
  rmSync(temporaryDirectory, { recursive: true, force: true });
});

test("одна заметка создаёт ровно четыре новые карточки", () => {
  database.replaceTemplates({
    css: ".card {}",
    templates: [0, 1, 2].map((ord) => ({
      ord,
      name: `Card ${ord + 1}`,
      front: "{{Word}}",
      back: "{{Word}} {{Transcription}} {{#Audio}}<div>{{Audio}}</div>{{/Audio}}",
    })),
  });
  const deck = database.createDeck("Test");
  const note = database.createNote(deck.id, { word: "quell", transcription: "/kwɛl/" });
  const counts = database.listDecks(new Date())[0];
  assert.equal(counts.total_cards, 4);
  assert.equal(counts.new_count, 4);
  assert.equal(counts.due_count, 4);

  assert.equal(database.listCards({ deckId: deck.id }).length, 4);
  assert.equal(database.listCards({ query: "quell kwɛl" }).length, 4);
  assert.equal(database.listCards({ deckId: deck.id, query: "missing" }).length, 0);

  const firstCard = database.listCards({ deckId: deck.id })[0];
  for (const listedCard of database.listCards({ deckId: deck.id })) {
    const templateDetails = database.getCardDetails(listedCard.id);
    assert.ok(templateDetails.back_template.includes("{{Image}}"));
    if (listedCard.template_ord === 1) {
      assert.ok(templateDetails.front_template.includes("{{Image}}"));
      if (templateDetails.template_ord === 0) {
        assert.match(templateDetails.front_template, /{{#HintEN}}{{HintEN}}{{\/HintEN}}/);
        assert.match(templateDetails.front_template, /{{\^HintEN}}{{MeaningEN}}{{\/HintEN}}/);
      }
    }
  }
  const detailsBefore = database.getCardDetails(firstCard.id);
  assert.equal(detailsBefore.word, "quell");
  assert.ok(detailsBefore.back_template.includes("{{AudioInfo}}"));
  database.updateNoteAudio(note.id, {
    audio: "[sound:pronunciations/quell.ogg]",
    audioMeta: JSON.stringify({ status: "found", accent: "UK", isUk: true }),
  });
  assert.equal(database.getNote(note.id).audio, "[sound:pronunciations/quell.ogg]");
  assert.match(database.getNote(note.id).audio_meta, /"status":"found"/);
  database.updateNote(note.id, {
    word: "quiet",
    transcription: "/ˈkwaɪət/",
    meaning_ru: "тихий",
  });
  const detailsAfter = database.getCardDetails(firstCard.id);
  assert.equal(detailsAfter.word, "quiet");
  assert.equal(detailsAfter.transcription, "/ˈkwaɪət/");
  assert.equal(detailsAfter.meaning_ru, "тихий");

  const cardBefore = database.nextDueCard(deck.id, new Date());
  const reviewedAt = new Date();
  const result = applyRating(cardBefore, 3, reviewedAt);
  const cardAfter = fsrsCardToRow(result.card);
  database.saveReview(cardBefore, cardAfter, {
    rating: 3,
    reviewed_at: reviewedAt.toISOString(),
  });
  const saved = database.getCard(cardBefore.id);
  assert.equal(saved.reps, 1);
  assert.equal(saved.last_review, reviewedAt.toISOString());
});

test("Kaishi импортируется отдельным шаблоном и не меняет три английских шаблона", () => {
  const payload = {
    format: 1,
    noteType: "japanese_kiku",
    deckPath: "Japanese::Kaishi 1.5k",
    notes: [
      {
        sourceGuid: "jp-one",
        sourceOrder: 2,
        fields: {
          Expression: "本",
          ExpressionReading: "ほん",
          ExpressionFurigana: "本[ほん]",
          MainDefinition: "book",
          Sentence: "本です。",
          SentenceFurigana: "本[ほん]です。",
          Frequency: "499",
          KanjiDetails: "<article>Книга</article>",
          RelatedWords: "<section>日本語</section>",
        },
      },
      {
        sourceGuid: "jp-two",
        sourceOrder: 1,
        fields: {
          Expression: "私",
          ExpressionReading: "わたし",
          MainDefinition: "I",
          Sentence: "私はアンです。",
        },
      },
    ],
  };
  const imported = database.importJapanesePayload(payload, { now: new Date("2026-09-15T08:00:00Z") });
  assert.equal(imported.imported, 2);
  assert.equal(imported.cardsCreated, 2);
  assert.equal(imported.templateOrd, 100);
  assert.equal(database.templateCount(), 3);

  const parent = database.listDecks().find((deck) => deck.name === "Japanese");
  const deck = database.listDecks().find((candidate) => candidate.name === "Japanese::Kaishi 1.5k");
  assert.equal(parent.has_children, true);
  assert.equal(deck.total_cards, 2);
  const cards = database.listCards({ deckId: deck.id });
  assert.equal(cards.length, 2);
  assert.equal(cards[0].template_ord, 100);
  assert.equal(database.listCards({ query: "日本語" }).length, 1);

  const details = database.getCardDetails(cards.find((card) => card.word === "本").id);
  assert.equal(details.note_type, "japanese_kiku");
  assert.match(details.front_template, /Kiku RU/);
  assert.match(details.back_template, /RelatedWords/);
  assert.equal(JSON.parse(details.fields_json).ExpressionReading, "ほん");

  const schedulingBeforeEdit = database.getCard(details.id);
  database.updateNote(details.note_id, { meaning_en: "book; volume", meaning_ru: "книга" });
  const edited = database.getCardDetails(details.id);
  assert.equal(JSON.parse(edited.fields_json).MainDefinition, "book; volume");
  assert.equal(edited.meaning_ru, "книга");
  assert.deepEqual(database.getCard(details.id), schedulingBeforeEdit);

  const repeated = database.importJapanesePayload(payload);
  assert.equal(repeated.imported, 0);
  assert.equal(repeated.skipped, 2);
});

test("лимит считается по британской дате и каждая новая карточка тратит единицу", () => {
  const deck = database.createDeck("Daily limits");
  database.updateDeckSettings(deck.id, { dailyNewLimit: 1 });
  const baseTime = new Date("2026-08-30T12:00:00.000Z");
  const firstNote = database.createNote(deck.id, {
    word: "first word",
    meaning_ru: "первое слово",
    sentence: "The <b>first word</b> is here.",
  }, { now: baseTime });
  const secondNote = database.createNote(deck.id, {
    word: "second word",
    meaning_ru: "второе слово",
    sentence: "The <b>second word</b> is here.",
  }, { now: baseTime });

  const firstNew = database.nextDueCard(deck.id, baseTime);
  assert.equal(firstNew.note_id, firstNote.id);
  const firstLearning = applyRating(firstNew, 3, baseTime);
  database.saveReview(firstNew, fsrsCardToRow(firstLearning.card), {
    rating: 3,
    reviewed_at: baseTime.toISOString(),
  });

  // Другой новый шаблон этого слова и второе новое слово пока закрыты.
  assert.equal(database.nextDueCard(deck.id, new Date(baseTime.getTime() + 5000)), undefined);
  const deckStatus = database.listDecks(new Date(baseTime.getTime() + 5000))
    .find((item) => item.id === deck.id);
  assert.equal(deckStatus.daily_new_limit, 1);
  assert.equal(deckStatus.introduced_today, 1);
  assert.equal(deckStatus.new_count, 0);
  assert.equal(deckStatus.learning_count, 0);
  assert.equal(deckStatus.review_count, 0);
  assert.equal(deckStatus.due_count, 0);

  // Тот же тип карточки может вернуться как Learning в этот же календарный день.
  const firstLearningDue = new Date(database.getCard(firstNew.id).due);
  const sameTypeLearning = database.nextDueCard(deck.id, firstLearningDue);
  assert.equal(sameTypeLearning.id, firstNew.id);
  assert.notEqual(sameTypeLearning.state, 0);
  const firstGraduated = applyRating(sameTypeLearning, 4, firstLearningDue);
  database.saveReview(sameTypeLearning, fsrsCardToRow(firstGraduated.card), {
    rating: 4,
    reviewed_at: firstLearningDue.toISOString(),
  });

  // До британской полуночи второй новый шаблон остаётся закрытым.
  assert.equal(
    database.nextDueCard(deck.id, new Date("2026-08-30T22:59:59.999Z")),
    undefined,
  );

  // В 00:00 Europe/London летом начинается новый календарный день (23:00 UTC).
  const nextLondonDay = new Date("2026-08-30T23:00:00.000Z");
  const secondTemplate = database.nextDueCard(deck.id, nextLondonDay);
  assert.equal(secondTemplate.note_id, firstNote.id);
  assert.notEqual(secondTemplate.id, firstNew.id);
  assert.equal(secondTemplate.state, 0);
  const secondTemplateResult = applyRating(secondTemplate, 4, nextLondonDay);
  database.saveReview(secondTemplate, fsrsCardToRow(secondTemplateResult.card), {
    rating: 4,
    reviewed_at: nextLondonDay.toISOString(),
  });

  // Как в Anki, каждый новый шаблон является новой карточкой и расходует лимит.
  assert.equal(database.nextDueCard(deck.id, new Date(nextLondonDay.getTime() + 1)), undefined);
  const secondDayStatus = database.listDecks(new Date(nextLondonDay.getTime() + 1))
    .find((item) => item.id === deck.id);
  assert.equal(secondDayStatus.introduced_today, 1);
  assert.equal(secondDayStatus.new_count, 0);

  // На третий календарный день открывается третий шаблон первого слова.
  const thirdLondonDay = new Date("2026-08-31T23:00:00.000Z");
  const thirdTemplate = database.nextDueCard(deck.id, thirdLondonDay);
  assert.equal(thirdTemplate.note_id, firstNote.id);
  assert.equal(thirdTemplate.state, 0);
  const thirdTemplateResult = applyRating(thirdTemplate, 4, thirdLondonDay);
  database.saveReview(thirdTemplate, fsrsCardToRow(thirdTemplateResult.card), {
    rating: 4,
    reviewed_at: thirdLondonDay.toISOString(),
  });

  // На четвёртый день доступна карточка ввода того же слова; она тоже тратит лимит.
  const fourthLondonDay = new Date("2026-09-01T23:00:00.000Z");
  const typing = database.nextDueCard(deck.id, fourthLondonDay);
  assert.equal(typing.note_id, firstNote.id);
  assert.equal(typing.template_ord, 3);
  database.saveReview(typing, fsrsCardToRow(applyRating(typing, 4, fourthLondonDay).card), {rating:4,reviewed_at:fourthLondonDay.toISOString()});
  assert.equal(database.listDecks(fourthLondonDay).find(d=>d.id===deck.id).introduced_today,1);
  const fifthLondonDay = new Date("2026-09-02T23:00:00.000Z");
  let secondWord = database.nextDueCard(deck.id, fifthLondonDay);
  // К пятому дню FSRS уже может назначить повтор первого слова: очередь
  // по-прежнему должна обслужить его раньше нового слова.
  if (secondWord.state !== 0) {
    assert.equal(secondWord.note_id, firstNote.id);
    database.saveReview(secondWord, fsrsCardToRow(applyRating(secondWord, 4, fifthLondonDay).card), {rating:4,reviewed_at:fifthLondonDay.toISOString()});
    secondWord = database.nextDueCard(deck.id, fifthLondonDay);
  }
  assert.equal(secondWord.note_id, secondNote.id);
  assert.equal(secondWord.state, 0);
});

test("ответ на один шаблон скрывает остальные шаблоны слова до местной полуночи", () => {
  const deck = database.createDeck("Daily sibling lock");
  const baseTime = new Date("2026-09-15T12:00:00.000Z");
  const note = database.createNote(deck.id, {
    word: "three directions",
    meaning_ru: "три направления",
    sentence: "One word has <b>three directions</b>.",
  }, { now: baseTime });
  const cards = database.listCards({ deckId: deck.id })
    .filter((card) => card.note_id === note.id)
    .sort((left, right) => left.id - right.id);

  // Два шаблона уже находятся в Review и оба назначены на сегодня.
  database.db.prepare(`
    UPDATE cards SET
      due = ?, stability = 3, difficulty = 5, elapsed_days = 1,
      scheduled_days = 1, learning_steps = 0, reps = 3, lapses = 0,
      state = 2, last_review = ?
    WHERE id IN (?, ?)
  `).run(
    baseTime.toISOString(),
    "2026-09-14T12:00:00.000Z",
    cards[0].id,
    cards[1].id,
  );

  const firstReview = database.nextDueCard(deck.id, baseTime);
  assert.equal(firstReview.note_id, note.id);
  assert.equal(firstReview.state, 2);
  let queueStatus = database.listDecks(baseTime).find((item) => item.id === deck.id);
  assert.equal(queueStatus.new_count, 2);
  assert.equal(queueStatus.learning_count, 0);
  assert.equal(queueStatus.review_count, 2);
  assert.equal(queueStatus.due_count, 4);

  // «Снова» оставляет тот же шаблон в Relearning, но закрывает два соседних.
  const relearning = applyRating(firstReview, 1, baseTime);
  database.saveReview(firstReview, fsrsCardToRow(relearning.card), {
    rating: 1,
    reviewed_at: baseTime.toISOString(),
  });
  assert.equal(database.nextDueCard(deck.id, new Date(baseTime.getTime() + 1000)), undefined);
  queueStatus = database.listDecks(new Date(baseTime.getTime() + 1000)).find((item) => item.id === deck.id);
  assert.equal(queueStatus.new_count, 0);
  assert.equal(queueStatus.learning_count, 0);
  assert.equal(queueStatus.review_count, 0);
  assert.equal(queueStatus.due_count, 0);

  // Когда наступил короткий шаг, вернуться может именно эта же карточка.
  const sameCardDue = new Date(database.getCard(firstReview.id).due);
  const sameCard = database.nextDueCard(deck.id, sameCardDue);
  assert.equal(sameCard.id, firstReview.id);
  queueStatus = database.listDecks(sameCardDue).find((item) => item.id === deck.id);
  assert.equal(queueStatus.learning_count, 1);
  assert.equal(queueStatus.review_count, 0);
  assert.equal(queueStatus.due_count, 1);
  const graduated = applyRating(sameCard, 3, sameCardDue);
  database.saveReview(sameCard, fsrsCardToRow(graduated.card), {
    rating: 3,
    reviewed_at: sameCardDue.toISOString(),
  });

  // Другой due Review и третий New скрыты до конца календарного дня.
  assert.equal(database.nextDueCard(deck.id, new Date("2026-09-15T22:59:59.999Z")), undefined);

  // После полуночи Europe/London следующий due-шаблон снова доступен.
  const nextDayCard = database.nextDueCard(deck.id, new Date("2026-09-15T23:00:00.000Z"));
  assert.equal(nextDayCard.note_id, note.id);
  assert.notEqual(nextDayCard.id, firstReview.id);
  assert.equal(nextDayCard.state, 2);
});

test("Anki-счётчики относят intraday Learning в Учу, а interday Learning в Повтор", () => {
  const deck = database.createDeck("Anki counter queues");
  const now = new Date("2026-09-16T12:00:00.000Z");
  const note = database.createNote(deck.id, { word: "queue semantics" }, { now });
  const cards = database.listCards({ deckId: deck.id })
    .filter((card) => card.note_id === note.id)
    .sort((left, right) => left.id - right.id);
  const update = database.db.prepare(`
    UPDATE cards SET state = ?, scheduled_days = ?, reps = 1, due = ?, last_review = ?
    WHERE id = ?
  `);
  update.run(1, 0, now.toISOString(), "2026-09-15T10:00:00.000Z", cards[0].id);
  update.run(1, 1, now.toISOString(), "2026-09-15T10:00:00.000Z", cards[1].id);
  update.run(2, 7, now.toISOString(), "2026-09-09T10:00:00.000Z", cards[2].id);

  const status = database.listDecks(now).find((item) => item.id === deck.id);
  assert.equal(status.new_count, 1);
  assert.equal(status.learning_count, 1);
  assert.equal(status.review_count, 2);
  assert.equal(status.due_count, 4);
});

test("родительская колода учит всю ветку и складывает лимиты дочерних колод", () => {
  const english = database.createDeck("English");
  const movies = database.createDeck("Movies", { parentId: english.id });
  const books = database.createDeck("Books", { parentId: english.id });
  database.updateDeckSettings(movies.id, { dailyNewLimit: 1 });
  database.updateDeckSettings(books.id, { dailyNewLimit: 1 });

  const baseTime = new Date("2026-08-30T12:00:00.000Z");
  const movieFirst = database.createNote(movies.id, { word: "movie one" }, { now: baseTime });
  database.createNote(movies.id, { word: "movie two" }, { now: baseTime });
  const bookFirst = database.createNote(books.id, { word: "book one" }, { now: baseTime });
  database.createNote(books.id, { word: "book two" }, { now: baseTime });

  const decks = database.listDecks(new Date());
  const parentStatus = decks.find((deck) => deck.id === english.id);
  const moviesStatus = decks.find((deck) => deck.id === movies.id);
  assert.equal(parentStatus.display_name, "English");
  assert.equal(parentStatus.has_children, true);
  assert.equal(parentStatus.can_set_limit, false);
  assert.equal(parentStatus.total_cards, 16);
  assert.equal(parentStatus.aggregate_daily_new_limit, 2);
  assert.equal(parentStatus.new_count, 2);
  assert.equal(parentStatus.due_count, 2);
  assert.equal(moviesStatus.new_count, 1);
  assert.equal(moviesStatus.due_count, 1);
  assert.equal(moviesStatus.path, "English::Movies");
  assert.equal(moviesStatus.depth, 1);
  assert.equal(database.listCards({ deckId: english.id }).length, 16);
  assert.equal(database.listCards({ deckId: movies.id }).length, 8);

  const movieCard = database.nextDueCard(english.id, baseTime);
  assert.equal(movieCard.note_id, movieFirst.id);
  const movieResult = applyRating(movieCard, 4, baseTime);
  database.saveReview(movieCard, fsrsCardToRow(movieResult.card), {
    rating: 4,
    reviewed_at: baseTime.toISOString(),
  });
  assert.equal(database.nextDueCard(movies.id, new Date(baseTime.getTime() + 5000)), undefined);
  let branchStatus = database.listDecks(new Date(baseTime.getTime() + 5000));
  assert.equal(branchStatus.find((deck) => deck.id === movies.id).new_count, 0);
  assert.equal(branchStatus.find((deck) => deck.id === movies.id).due_count, 0);
  assert.equal(branchStatus.find((deck) => deck.id === english.id).new_count, 1);
  assert.equal(branchStatus.find((deck) => deck.id === english.id).due_count, 1);
  const bookCard = database.nextDueCard(english.id, new Date(baseTime.getTime() + 5000));
  assert.equal(bookCard.note_id, bookFirst.id);
  const bookResult = applyRating(bookCard, 4, new Date(baseTime.getTime() + 5000));
  database.saveReview(bookCard, fsrsCardToRow(bookResult.card), {
    rating: 4,
    reviewed_at: new Date(baseTime.getTime() + 5000).toISOString(),
  });
  assert.equal(database.nextDueCard(english.id, new Date(baseTime.getTime() + 6000)), undefined);
  branchStatus = database.listDecks(new Date(baseTime.getTime() + 6000));
  assert.equal(branchStatus.find((deck) => deck.id === english.id).new_count, 0);
  assert.equal(branchStatus.find((deck) => deck.id === english.id).due_count, 0);

  const nextLondonDay = new Date("2026-08-30T23:00:00.000Z");
  assert.equal(database.nextDueCard(english.id, nextLondonDay).note_id, movieFirst.id);

  const fantasy = database.createDeck("Fantasy", { parentId: books.id });
  assert.equal(fantasy.name, "English::Books::Fantasy");
  const fantasyStatus = database.listDecks(new Date()).find((deck) => deck.id === fantasy.id);
  assert.equal(fantasyStatus.parent_id, books.id);
  assert.equal(fantasyStatus.depth, 2);
});

test("заметка переносится целиком, а удаление каскадно убирает четыре карточки и reviews", () => {
  const sourceDeck = database.createDeck("Move source");
  const destinationDeck = database.createDeck("Move destination");
  const note = database.createNote(sourceDeck.id, { word: "movable word" });
  const cards = database.listCards({ deckId: sourceDeck.id }).filter((card) => card.note_id === note.id);
  assert.equal(cards.length, 4);

  const reviewedAt = new Date();
  const cardBefore = database.getCard(cards[0].id);
  const scheduled = applyRating(cardBefore, 3, reviewedAt);
  database.saveReview(cardBefore, fsrsCardToRow(scheduled.card), {
    rating: 3,
    reviewed_at: reviewedAt.toISOString(),
  });
  const schedulingBeforeMove = database.getCard(cards[0].id);

  const moved = database.updateNote(note.id, {}, { deckId: destinationDeck.id });
  assert.equal(moved.deck_id, destinationDeck.id);
  assert.equal(database.listCards({ deckId: sourceDeck.id }).filter((card) => card.note_id === note.id).length, 0);
  assert.equal(database.listCards({ deckId: destinationDeck.id }).filter((card) => card.note_id === note.id).length, 4);
  assert.deepEqual(database.getCard(cards[0].id), schedulingBeforeMove);

  const reviewCountBeforeDelete = database.db.prepare("SELECT COUNT(*) AS count FROM review_log").get().count;
  const deletion = database.deleteNote(note.id);
  assert.equal(deletion.cardsDeleted, 4);
  assert.equal(deletion.reviewsDeleted, 1);
  assert.equal(deletion.mediaKept, true);
  assert.equal(database.getNote(note.id), undefined);
  assert.equal(database.db.prepare("SELECT COUNT(*) AS count FROM cards WHERE note_id = ?").get(note.id).count, 0);
  assert.equal(
    database.db.prepare("SELECT COUNT(*) AS count FROM review_log").get().count,
    reviewCountBeforeDelete - 1,
  );
});

test("отобранная английская лексика импортируется по четыре карточки и без дублей", () => {
  const protectedCard = database.listCards()[0];
  const schedulingBefore = database.getCard(protectedCard.id);
  const payload = {
    format: 1,
    noteType: "english_context",
    deckPath: "Vocabulary Import Test",
    notes: ["afraid", "cruel"].map((word, index) => ({
      sourceGuid: `selected-${word}`,
      sourceOrder: index,
      fields: {
        word,
        transcription: "/test/",
        meaning_en: `${word} definition`,
        meaning_ru: "Учебное значение",
        sentence: `A <b>${word}</b> example.`,
        audio: `[sound:english/vocabulary/${word}.mp3]`,
        audio_meta: JSON.stringify({ status: "imported" }),
        image: `<img src="english/vocabulary/${word}.jpg">`,
        source: "4000 Essential English Words",
        extra: '<section data-dictionary-version="2">details</section>',
        synonyms: "",
        fields_json: JSON.stringify({ CEFRLevel: "B2" }),
      },
    })),
  };

  for (const item of payload.notes) item.fields = reviewedFixture(item.fields);
  const first = database.importEnglishVocabularyPayload(payload);
  assert.equal(first.imported, 2);
  assert.equal(first.cardsCreated, 8);
  assert.equal(first.deck.daily_new_limit, 10);
  assert.equal(database.listCards({ deckId: first.deck.id }).length, 8);
  assert.deepEqual(database.getCard(protectedCard.id), schedulingBefore);

  const repeated = database.importEnglishVocabularyPayload(payload);
  assert.equal(repeated.imported, 0);
  assert.equal(repeated.skipped, 2);

  const ieltsPayload = {
    ...payload,
    sourceNamespace: "ielts",
    deckPath: "English::IELTS",
    dailyNewLimit: 7,
    notes: [{
      ...payload.notes[0],
      sourceGuid: "hyacinth",
      fields: { ...payload.notes[0].fields, word: "hyacinth" },
    }],
  };
  ieltsPayload.notes[0].fields = reviewedFixture({ ...ieltsPayload.notes[0].fields, sentence: "A <b>hyacinth</b> grows here." });
  const ielts = database.importEnglishVocabularyPayload(ieltsPayload);
  assert.equal(ielts.imported, 1);
  assert.equal(ielts.deck.name, "English::IELTS");
  assert.equal(ielts.deck.daily_new_limit, 7);
  assert.ok(database.findNoteBySourceGuid("ielts:hyacinth"));
});

test('новая английская заметка сохраняет отдельную подсказку для лицевой стороны', () => {
  const deck = database.createDeck('Hint persistence');
  const note = database.createNote(deck.id, {
    word: 'latch',
    meaning_en: 'A latch fastens a door.',
    hint_en: 'A small fastening that keeps a door closed.',
  });
  assert.equal(JSON.parse(database.getNote(note.id).fields_json).HintEN, 'A small fastening that keeps a door closed.');
  const cards = database.listCards({ deckId: deck.id });
  assert.equal(cards.length, 4);
  for (const card of cards) assert.equal(JSON.parse(database.getCardDetails(card.id).fields_json).HintEN, 'A small fastening that keeps a door closed.');
});

test('duplicate notices only identify older notes and never delete or merge either copy',()=>{
  database.resetDatabaseForTests();database.replaceTemplates({css:'',templates:[0,1,2].map(ord=>({ord,name:`T${ord}`,front:'{{Word}}',back:'{{MeaningRU}}'}))});
  const vocabulary=database.createDeck('English::Vocabulary'),movies=database.createDeck('English::Movies');
  const at=new Date('2026-10-01T00:00:00Z');
  const older=database.createNote(vocabulary.id,{word:'<b>To&nbsp;Deflect</b>'},{now:at});
  const newer=database.createNote(movies.id,{word:'deflect'},{now:at});
  const different=database.createNote(movies.id,{word:'defect'},{now:at});
  const card=database.listCards({deckId:vocabulary.id})[0];
  database.db.prepare('UPDATE cards SET reps=4, stability=12 WHERE id=?').run(card.id);
  assert.deepEqual(database.getOlderDuplicateNotes(older.id),[]);
  assert.deepEqual(database.getOlderDuplicateNotes(newer.id).map(n=>[n.id,n.deckName]),[[older.id,'English::Vocabulary']]);
  assert.deepEqual(database.getOlderDuplicateNotes(different.id),[]);
  assert.equal(database.db.prepare('SELECT count(*) AS n FROM notes').get().n,3);
  assert.equal(database.getCard(card.id).reps,4);
  database.updateNote(older.id,{word:'redirect'});assert.deepEqual(database.getOlderDuplicateNotes(newer.id),[]);
  database.updateNote(older.id,{word:'deflect'});assert.equal(database.getOlderDuplicateNotes(newer.id).length,1);
  database.deleteNote(older.id);assert.deepEqual(database.getOlderDuplicateNotes(newer.id),[]);assert.ok(database.getNote(newer.id));
});
