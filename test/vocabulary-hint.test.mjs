import test from "node:test";
import assert from "node:assert/strict";
import {
  answerLeaks,
  validateVocabularyHint,
  vocabularyHintBatchLine,
} from "../src/vocabulary-hint.mjs";

test("Vocabulary hint Batch просит отдельную подсказку со Structured Output", () => {
  const line = vocabularyHintBatchLine({
    word: "cruel",
    meaningEn: "When someone is cruel, they do bad things to hurt others.",
    partOfSpeech: "adjective",
  }, 0, "gpt-test");
  assert.equal(line.custom_id, "vocabulary-hint-0");
  assert.equal(line.url, "/v1/responses");
  assert.equal(line.body.text.format.type, "json_schema");
  assert.match(line.body.input[0].content[0].text, /cruel/);
});

test("естественная подсказка без ответа проходит проверку", () => {
  const hint = "Describes someone who deliberately hurts others or shows no kindness.";
  assert.equal(validateVocabularyHint({ word: "cruel" }, hint), hint);
});

test("прямой ответ и его неправильная форма отклоняются", () => {
  assert.deepEqual(answerLeaks("cruel", "A cruel person hurts others."), ["cruel"]);
  assert.deepEqual(answerLeaks("withdraw", "A soldier withdrew from the area."), ["withdrew"]);
  assert.throws(
    () => validateVocabularyHint({ word: "consist of sth" }, "Things that consist of several separate parts."),
    /раскрывает ответ/,
  );
});

test('русские заимствования раскрывают ответ, обычные переводы разрешены', async () => {
  const { reverseClueLeaks } = await import('../src/vocabulary-hint.mjs');
  for (const [word, clue] of [['paradox','Парадокс; противоречивая ситуация.'], ['paradox','Кажется парадоксальным.'], ['pessimistic','Пессимистичный взгляд.'], ['irony','Ироническое замечание.']]) assert.ok(reverseClueLeaks(word, clue).length, word);
  for (const [word, clue] of [['paradox','Кажущиеся несовместимыми факты одновременно верны.'], ['vessel','Судно; сосуд, ёмкость.'], ['pessimistic','Ожидающий плохого исхода.'], ['optimistic','Надеющийся на хороший исход.'], ['go','Идти; двигаться.']]) assert.deepEqual(reverseClueLeaks(word, clue), [], word);
  assert.deepEqual(reverseClueLeaks('withdraw','Солдат withdrew из боя.'), ['withdrew']);
});

test('подсказка не раскрывает основу ответа, данного в форме chuckles',()=>{
  assert.ok(answerLeaks('chuckles','The sound of chuckling quietly.').includes('chuckling'));
  assert.ok(answerLeaks('glasses','A glass container.').includes('glass'));
  assert.deepEqual(answerLeaks('gas','A gap filled with air.'),[]);
});

test('русское заимствование внутри многословного заголовка тоже раскрывает часть ответа',async()=>{
 const {reverseClueLeaks}=await import('../src/vocabulary-hint.mjs');
 assert.ok(reverseClueLeaks('water hyacinth','Водный гиацинт.').length);
 assert.deepEqual(reverseClueLeaks('water hyacinth','Плавающее растение с округлыми листьями.'),[]);
 assert.ok(reverseClueLeaks('physiology','Физиология человека.').length);
});
