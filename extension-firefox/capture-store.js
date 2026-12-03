globalThis.MemoryLoopCaptures = (() => {
  const limit = 6 * 1024 * 1024;
  function create({ webext, account }) {
    let chain = Promise.resolve();
    const serial = (fn) => {
      const t = chain.catch(() => {}).then(fn);
      chain = t.catch(() => {});
      return t;
    };
    const current = async () => {
      const r = (await webext.storage.session.get("productCaptures"))
        .productCaptures;
      const scope = await account.scope();
      return r?.scope.nonce === scope.nonce ? r : null;
    };
    async function write(record) {
      const scope = await account.scope();
      if (record.scope.nonce !== scope.nonce) throw Error("Аккаунт изменился.");
      await webext.storage.session.set({ productCaptures: record });
      const after = await account.scope().catch(() => null);
      if (after?.nonce !== scope.nonce) {
        if (
          (await webext.storage.session.get("productCaptures")).productCaptures
            ?.id === record.id
        )
          await webext.storage.session.remove("productCaptures");
        throw Error("Аккаунт изменился.");
      }
    }
    async function send(record) {
      if (record.image && !record.asset) {
        const encoded = record.image.split(",")[1],
          binary = atob(encoded),
          bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
        const asset = await account.request("/api/v1/media", {
          method: "POST",
          binary: bytes,
          key: record.uploadKey,
          scope: record.scope,
        });
        record.asset = asset.id;
        delete record.image;
        await write(record);
      }
      const result = await account.request("/api/v1/captures", {
        method: "POST",
        key: record.key,
        scope: record.scope,
        body: {
          deck_id: record.deckId,
          word: record.word,
          assist: record.assist,
          ...(record.asset ? { asset_id: record.asset } : {}),
          original_title: record.originalTitle || "",
          page_title: record.tab?.title || "",
          page_url: record.tab?.url || "",
          ...(record.subtitleContext ? {subtitle_context:record.subtitleContext} : {}),
        },
      });
      if ((await current())?.id === record.id)
        await webext.storage.session.remove("productCaptures");
      return result;
    }
    return {
      begin: (payload, tab, manual = false) =>
        serial(async () => {
          const old = await current();
          if (old?.stage === "sending")
            throw Error("Сначала повторите отправку предыдущего слова.");
          if (
            typeof payload.word !== "string" ||
            !payload.word.trim() ||
            payload.word.length > 200 ||
            !/^\d+$/.test(payload.deckId)
          )
            throw Error("Выберите колоду и слово.");
          const record = {
            id: crypto.randomUUID(),
            scope: await account.scope(),
            deckId: payload.deckId,
            word: payload.word.trim(),
            assist: payload.assist || "dictionary",
            tab: tab
              ? {
                  id: tab.id,
                  windowId: tab.windowId,
                  url: tab.url,
                  title: tab.title,
                }
              : null,
            created: Date.now(),
            stage: manual ? "sending" : "selecting",
            uploadKey: crypto.randomUUID(),
            key: crypto.randomUUID(),
          };
          await write(record);
          return manual ? send(record) : record;
        }),
      selection: async (id, tabId, frameId) => {
        const r = await current();
        if (
          !r ||
          r.id !== id ||
          r.stage !== "selecting" ||
          r.tab.id !== tabId ||
          frameId !== 0 ||
          Date.now() - r.created > 600000
        )
          throw Error("Сеанс захвата недоступен.");
        return r;
      },
      complete: (record, image, originalTitle, subtitleContext = null) =>
        serial(async () => {
          if (
            !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(image) ||
            image.length > (limit * 4) / 3 + 64
          )
            throw Error(
              "Кадр слишком большой. Выберите меньшую область (до6МиБ).",
            );
          record.subtitleContext=subtitleContext;
          record.image = image;
          record.originalTitle = String(originalTitle || "").slice(0, 5000);
          record.stage = "sending";
          await write(record);
          return send(record);
        }),
      retry: () =>
        serial(async () => {
          const r = await current();
          if (!r || r.stage !== "sending")
            throw Error("Нет незавершённой отправки.");
          return send(r);
        }),
      async status() {
        try {
          const r = await current();
          return {
            pending: r?.stage === "sending",
            word: r?.stage === "sending" ? r.word : "",
          };
        } catch {
          return { pending: false, word: "" };
        }
      },
    };
  }
  return { create };
})();
