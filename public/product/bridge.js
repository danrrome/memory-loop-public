const names = {
  english_cloze: "CLOZE",
  english_recognition: "RECOGNITION",
  english_reverse: "REVERSE",
  japanese_mining: "Kiku",
  kana_reading: "Kana",
};
const states = ["new", "learning", "review", "relearning"];
const fieldNames = {
  word: "Word",
  transcription: "Transcription",
  meaning_en: "MeaningEN",
  meaning_ru: "MeaningRU",
  sentence: "Sentence",
  extra: "Extra",
  synonyms: "Synonyms",
  source: "Source",
};
export const escapeText = (value) =>
  String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
const tags = new Set([
  "p",
  "div",
  "span",
  "strong",
  "em",
  "u",
  "s",
  "mark",
  "br",
  "h3",
  "h4",
  "ul",
  "ol",
  "li",
  "blockquote",
  "ruby",
  "rt",
  "details",
  "summary",
  "a",
]);
export function renderProductSide(side, media = new Map()) {
  const node = (n) => {
    if (n.type === "text") return escapeText(n.text);
    if (n.type === "image" || n.type === "audio") {
      const uri = media.get(n.asset_id);
      if (!uri) return "<p>Медиа недоступно</p>";
      const label = n.ai_generated ? "<small>Создано ИИ</small>" : "";
      return n.type === "image"
        ? `<figure><img alt="Иллюстрация" src="${escapeText(uri)}"></figure>`
        : `<div><audio controls preload="none" src="${escapeText(uri)}"></audio>${label}</div>`;
    }
    if (n.type !== "element" || !tags.has(n.tag)) return "";
    const contents = (n.children || []).map(node).join("");
    if (n.tag === "a") {
      let url;
      try {
        url = new URL(n.href);
      } catch {
        return contents;
      }
      return ["https:", "http:"].includes(url.protocol)
        ? `<a href="${escapeText(url.href)}" target="_blank" rel="noopener noreferrer">${contents}</a>`
        : contents;
    }
    return `<${n.tag}>${contents}${n.tag === "br" ? "" : `</${n.tag}>`}`;
  };
  const content = side.blocks
    .map(
      (b) =>
        `<section class="block ${escapeText(b.role)}">${b.nodes.map(node).join("")}</section>`,
    )
    .join("");
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src blob:; media-src blob:"><style>body{background:#0b0b16;color:#ededf6;font:19px/1.6 system-ui;margin:0;padding:24px;overflow-wrap:anywhere}section+section{margin-top:18px}.prompt,.word{font-size:30px;font-weight:650}.hint,.transcription,small{color:#aaa7bd}.meaning,.context{font-size:21px}img{max-width:100%;max-height:360px;border-radius:12px}figure{margin:0}audio{width:100%}rt{font-size:.55em}a{color:#a9b9ff}small{display:block}mark{background:#362952;color:#fff}</style></head><body>${content}</body></html>`;
}
export function createProductBridge({
  request,
  download = async () => null,
  version = () => 0,
  onUncertain = () => {},
  onSettled = () => {},
}) {
  const decks = new Map(),
    notes = new Map(),
    pending = new Map();
  let review = null,
    studyRevision = 0;
  const deckView = (d) => ({
    id: d.id,
    version: d.version,
    name: d.path,
    display_name: d.path.split("::").at(-1),
    depth: d.path.split("::").length - 1,
    has_children: [...decks.values()].some((x) =>
      x.path.startsWith(d.path + "::"),
    ),
    daily_new_limit: d.daily_new_limit,
    aggregate_daily_new_limit: [...decks.values()]
      .filter((x) => x.path === d.path || x.path.startsWith(d.path + "::"))
      .reduce((sum, x) => sum + x.daily_new_limit, 0),
    introduced_today: 0,
    total_cards: d.counters.new + d.counters.learn + d.counters.due,
    new_count: d.counters.new,
    learning_count: d.counters.learn,
    review_count: d.counters.due,
  });
  async function documents(p, scope) {
    const media = new Map();
    const walk = async (nodes) => {
      for (const n of nodes) {
        if (n.type === "image" || n.type === "audio") {
          if (!media.has(n.asset_id)) {
            try {
              media.set(n.asset_id, await download(n, scope));
            } catch (e) {
              if (e.code === "SESSION_CHANGED") throw e;
              media.set(n.asset_id, null);
            }
          }
        } else if (n.children) await walk(n.children);
      }
    };
    await walk([...p.front.blocks, ...p.back.blocks].flatMap((b) => b.nodes));
    if (scope !== version())
      throw Object.assign(Error("Аккаунт изменился."), {
        code: "SESSION_CHANGED",
      });
    return {
      frontDocument: renderProductSide(p.front, media),
      backDocument: renderProductSide(p.back, media),
    };
  }
  return {
    clear() {
      decks.clear();
      notes.clear();
      pending.clear();
      review = null;
      studyRevision++;
    },
    async request(path, options = {}) {
      const scope = version(),
        method = options.method || "GET",
        body = options.body ? JSON.parse(options.body) : null,
        url = new URL(path, "https://local.test");
      const call = async (p, o = {}) => {
        if (scope !== version())
          throw Object.assign(Error("Аккаунт изменился."), {
            code: "SESSION_CHANGED",
          });
        const result = await request("/api/v1" + p, {
          ...o,
          signal: options.signal,
        });
        if (scope !== version())
          throw Object.assign(Error("Аккаунт изменился."), {
            code: "SESSION_CHANGED",
          });
        return result;
      };
      const mutate = async (p, m, b) => {
        const cacheKey = method + " " + url.pathname,
          intent = pending.get(cacheKey) || {
            path: p,
            method: m,
            body: b,
            key: crypto.randomUUID(),
          };
        if (
          pending.has(cacheKey) &&
          JSON.stringify(intent.body) !== JSON.stringify(b)
        )
          throw Object.assign(
            Error("Сначала повторите прежнее действие без изменения полей."),
            { code: "UNCERTAIN_WRITE" },
          );
        pending.set(cacheKey, intent);
        try {
          const r = await call(intent.path, intent);
          pending.delete(cacheKey);
          onSettled();
          return r;
        } catch (e) {
          if (e.uncertain) onUncertain();
          else {
            pending.delete(cacheKey);
            onSettled();
          }
          throw e;
        }
      };
      if (url.pathname === "/api/decks" && method === "GET") {
        const all = [];
        let cursor = null;
        do {
          const page = await call(
            "/decks?limit=100" +
              (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""),
          );
          all.push(...page.items);
          cursor = page.next_cursor;
        } while (cursor);
        decks.clear();
        for (const d of all) decks.set(d.id, d);
        return { decks: all.map(deckView) };
      }
      if (url.pathname === "/api/decks" && method === "POST") {
        const parent = body.parentId ? decks.get(String(body.parentId)) : null;
        if (body.parentId && !parent)
          throw Error("Выберите свою родительскую колоду.");
        return {
          deck: await mutate("/decks", "POST", {
            path: (parent ? parent.path + "::" : "") + body.name,
            daily_new_limit: 10,
          }),
        };
      }
      const deckMatch = /^\/api\/decks\/(\d+)$/.exec(url.pathname);
      if (deckMatch && method === "PUT") {
        const d = decks.get(deckMatch[1]);
        return {
          deck: await mutate("/decks/" + d.id, "PATCH", {
            expected_version: d.version,
            daily_new_limit: body.dailyNewLimit,
          }),
        };
      }
      if (url.pathname === "/api/stats") {
        const q = new URLSearchParams({
          period: url.searchParams.get("period") || "30",
          include_children: "true",
        });
        if (url.searchParams.get("deckId"))
          q.set("deck_id", url.searchParams.get("deckId"));
        return { statistics: await call("/statistics?" + q) };
      }
      if (url.pathname === "/api/study/next") {
        const currentStudy = ++studyRevision;
        const id = url.searchParams.get("deckId"),
          r = await call(
            "/study/next?deck_id=" +
              encodeURIComponent(id) +
              "&include_children=true",
          ),
          c = r.card;
        if (currentStudy !== studyRevision)
          throw Object.assign(Error("Вопрос уже изменился."), {
            code: "STALE_READ",
          });
        if (!c) {
          review = null;
          return {
            card: null,
            deck: { name: decks.get(id)?.path || "Колода" },
            ratings: null,
            emptyReason: r.empty_reason,
            nextDue: r.next_due_at,
          };
        }
        const rendered = await documents(c.presentation, scope);
        if (currentStudy !== studyRevision)
          throw Object.assign(Error("Вопрос уже изменился."), {
            code: "STALE_READ",
          });
        review = {
          card_id: c.id,
          expected_version: c.version,
          expected_note_version: c.note_version,
          review_id: crypto.randomUUID(),
        };
        return {
          card: {
            id: c.id,
            noteId: c.note_id,
            noteType: c.presentation.note_type,
            templateName: names[c.template_key],
            fields: {},
            ...rendered,
          },
          ratings: Object.fromEntries(
            c.grade_options.map((o) => [
              o.rating,
              { interval: o.interval_label },
            ]),
          ),
          reviewedAt: r.server_time,
          deck: { name: decks.get(id)?.path || "Колода" },
        };
      }
      const grade = /^\/api\/cards\/(\d+)\/review$/.exec(url.pathname);
      if (grade) {
        if (!review || review.card_id !== grade[1])
          throw Error("Обновите вопрос перед ответом.");
        review.rating ??= body.rating;
        const r = await mutate("/reviews", "POST", review);
        review = null;
        return r;
      }
      if (url.pathname === "/api/cards") {
        const q = new URLSearchParams({
          limit: "30",
          include_children: "true",
        });
        for (const [from, to] of [
          ["deckId", "deck_id"],
          ["q", "q"],
          ["cursor", "cursor"],
        ])
          if (url.searchParams.get(from)) q.set(to, url.searchParams.get(from));
        const r = await call("/cards?" + q);
        return {
          cards: r.items.map((c) => ({
            ...c,
            state: states.indexOf(c.state),
            deck_name: decks.get(c.deck_id)?.path || "",
            template_name:
              names[
                {
                  0: "english_cloze",
                  1: "english_recognition",
                  2: "english_reverse",
                  100: "japanese_mining",
                  101: "kana_reading",
                  200: "kana_reading",
                }[c.template_ord]
              ],
          })),
          nextCursor: r.next_cursor,
        };
      }
      const cardMatch = /^\/api\/cards\/(\d+)$/.exec(url.pathname);
      if (cardMatch) {
        const c = await call("/cards/" + cardMatch[1]),
          p = await call("/cards/" + cardMatch[1] + "/presentation"),
          n = await call("/notes/" + c.note_id);
        if (p.note_version !== n.version || p.card_version !== c.version)
          throw Error("Карточка изменилась. Откройте её ещё раз.");
        notes.set(n.id, n);
        let f = n.display_fields;
        if (n.note_type === "japanese_kiku")
          f = {
            word: f.Expression,
            transcription: f.ExpressionReading,
            meaning_en: f.MainDefinition,
            meaning_ru: f.MainDefinition,
            sentence: f.Sentence,
            extra: f.Notes,
          };
        return {
          card: {
            id: c.id,
            noteId: n.id,
            deckId: n.deck_id,
            noteType: n.note_type,
            templateOrd: c.template_ord,
            templateName: names[c.template_key],
            scheduling: { state: states.indexOf(c.state), due: c.due },
            fields: Object.fromEntries(
              Object.entries(fieldNames).map(([k, name]) => [name, f[k] || ""]),
            ),
            ...(await documents(p, scope)),
          },
          deck: deckView(decks.get(n.deck_id)),
        };
      }
      if (url.pathname === "/api/notes" && method === "POST")
        return {
          note: await mutate("/notes", "POST", {
            deck_id: String(body.deckId),
            note_type: "english_context",
            fields: Object.fromEntries(
              Object.entries(body.fields).map(([k, v]) => [k, escapeText(v)]),
            ),
          }),
          warning:
            "Поля сохранены из формы; автозаполнение доступно в приложении.",
        };
      const noteMatch = /^\/api\/notes\/(\d+)$/.exec(url.pathname);
      if (noteMatch) {
        const n = notes.get(noteMatch[1]);
        if (!n) throw Error("Обновите заметку.");
        if (method === "DELETE") {
          await mutate(
            "/notes/" + n.id + "?expected_version=" + n.version,
            "DELETE",
          );
          return { cardsDeleted: n.note_type === "english_context" ? 3 : 1 };
        }
        const map =
          n.note_type === "japanese_kiku"
            ? {
                word: "Expression",
                transcription: "ExpressionReading",
                meaning_en: "MainDefinition",
                meaning_ru: "MainDefinition",
                sentence: "Sentence",
                extra: "Notes",
              }
            : Object.fromEntries(Object.keys(fieldNames).map((k) => [k, k]));
        const fields = {};
        for (const [key, value] of Object.entries(body.fields)) {
          const target = map[key];
          if (target && value !== (n.display_fields[target] || ""))
            fields[target] = escapeText(value);
        }
        const changes = {
          expected_version: n.version,
          ...(Object.keys(fields).length ? { fields } : {}),
          ...(String(body.deckId) !== n.deck_id
            ? { deck_id: String(body.deckId) }
            : {}),
        };
        if (Object.keys(changes).length === 1) return { note: n };
        return { note: await mutate("/notes/" + n.id, "PATCH", changes) };
      }
      throw Error("Операция ещё не поддерживается продуктовым веб-клиентом.");
    },
  };
}
