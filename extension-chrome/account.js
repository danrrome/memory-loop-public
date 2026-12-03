// This file is identical in both packages. Secrets stay in the trusted background context.
globalThis.MemoryLoopAccount = (() => {
  const marker = "Memory-Loop-Capture/2";
  function serverOrigin(value) {
    let u;
    try {
      u = new URL(value);
    } catch {
      throw Error("Укажите адрес сервера.");
    }
    if (
      u.username ||
      u.password ||
      u.search ||
      u.hash ||
      u.pathname !== "/" ||
      (u.protocol !== "https:" &&
        !(
          u.protocol === "http:" &&
          ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)
        ))
    )
      throw Error(
        "Нужен HTTPS-адрес без пути; HTTP доступен только на этом компьютере.",
      );
    return u.origin;
  }
  function create({ webext, fetcher = fetch, onClear = () => {} }) {
    let chain = Promise.resolve();
    const init = (async () => {
      if (webext.storage.session.setAccessLevel)
        await webext.storage.session.setAccessLevel({
          accessLevel: "TRUSTED_CONTEXTS",
        });
      await webext.storage.local.remove([
        "serverUsername",
        "serverPassword",
        "deckId",
      ]);
      await webext.storage.session.remove([
        "serverConnection",
        "serverPassword",
      ]);
    })();
    const serial = (fn) => {
      const task = chain
        .catch(() => {})
        .then(() => init)
        .then(fn);
      chain = task.catch(() => {});
      return task;
    };
    const stored = async () => {
      await init;
      return (
        (await webext.storage.session.get("productAccount")).productAccount ||
        null
      );
    };
    const same = (a, b) =>
      a &&
      b &&
      a.nonce === b.nonce &&
      a.profile.id === b.profile.id &&
      a.serverUrl === b.serverUrl;
    async function raw(
      server,
      path,
      { method = "GET", body, token, key, binary } = {},
    ) {
      let r;
      try {
        r = await fetcher(server + path, {
          method,
          credentials: "omit",
          redirect: "error",
          cache: "no-store",
          signal: AbortSignal.timeout(20000),
          headers: {
            Accept: "application/json",
            "X-Memory-Loop-Extension": marker,
            ...(token ? { Authorization: "Bearer " + token } : {}),
            ...(key ? { "Idempotency-Key": key } : {}),
            ...(binary
              ? { "Content-Type": "image/png" }
              : body !== undefined
                ? { "Content-Type": "application/json" }
                : {}),
          },
          ...(binary
            ? { body: binary }
            : body !== undefined
              ? { body: JSON.stringify(body) }
              : {}),
        });
      } catch {
        throw Object.assign(
          Error("Нет ответа сервера. Проверьте соединение."),
          { uncertain: method !== "GET", code: "NETWORK" },
        );
      }
      let data;
      try {
        const text = await r.text();
        if (text.length > 2 * 1024 * 1024) throw Error();
        data = JSON.parse(text);
      } catch {
        throw Object.assign(Error("Сервер вернул некорректный ответ."), {
          uncertain: method !== "GET",
          code: "INVALID_RESPONSE",
        });
      }
      if (!r.ok)
        throw Object.assign(
          Error(data.error?.message || "Действие не выполнено."),
          {
            code: data.error?.code || "SERVER",
            uncertain: method !== "GET" && r.status >= 500,
          },
        );
      return data;
    }
    async function clear() {
      await webext.storage.session.remove([
        "productAccount",
        "productDeck",
        "productCaptures",
      ]);
      await onClear();
    }
    async function revokePending() {
      const pending = (await webext.storage.session.get("pendingRevocation"))
        .pendingRevocation;
      if (!pending) return;
      try {
        await raw(pending.serverUrl, "/api/v1/auth/extension/session", {
          method: "DELETE",
          token: pending.token,
        });
      } catch (e) {
        if (!["UNAUTHENTICATED", "FORBIDDEN"].includes(e.code))
          throw Error(
            "Локальные данные очищены, но выход на сервере не подтверждён. Повторите выход при восстановлении связи.",
          );
      }
      await webext.storage.session.remove("pendingRevocation");
    }
    async function logout() {
      const previous = await stored();
      if (previous)
        await webext.storage.session.set({
          pendingRevocation: {
            serverUrl: previous.serverUrl,
            token: previous.token,
          },
        });
      await clear();
      await revokePending();
      return { signedIn: false };
    }
    const snapshot = (s) =>
      s
        ? {
            signedIn: true,
            serverUrl: s.serverUrl,
            profile: s.profile,
            expires_at: s.expires_at,
            nonce: s.nonce,
          }
        : { signedIn: false };
    return {
      initialize: () => init,
      login: (settings) =>
        serial(async () => {
          const server = serverOrigin(settings.serverUrl);
          await logout();
          const result = await raw(server, "/api/v1/auth/extension/session", {
            method: "POST",
            body: { email: settings.email, password: settings.password },
          });
          if (
            !/^mlc_[A-Za-z0-9_-]{43}$/.test(result.token || "") ||
            !result.profile?.id
          )
            throw Error("Некорректный сеанс сервера.");
          const s = {
            serverUrl: server,
            token: result.token,
            profile: result.profile,
            expires_at: result.expires_at,
            nonce: crypto.randomUUID(),
          };
          await webext.storage.session.set({ productAccount: s });
          await webext.storage.local.set({ serverUrl: server });
          return snapshot(s);
        }),
      logout: () => serial(logout),
      async status() {
        const s = await stored();
        if (!s)
          return {
            ...snapshot(null),
            logoutPending: !!(
              await webext.storage.session.get("pendingRevocation")
            ).pendingRevocation,
          };
        try {
          const r = await this.request("/api/v1/auth/extension/session");
          return snapshot({ ...s, profile: r.profile });
        } catch (e) {
          if (e.code === "UNAUTHENTICATED") return snapshot(null);
          throw e;
        }
      },
      async scope() {
        const s = await stored();
        if (!s) throw Error("Войдите в аккаунт.");
        return snapshot(s);
      },
      async request(path, options = {}) {
        if (
          !/^\/api\/v1\/(auth\/extension\/session|me|decks|media|captures)(?:\?|\/|$)/.test(
            path,
          ) ||
          path.includes("..")
        )
          throw Error("Запрос не разрешён.");
        const s = await stored();
        if (!s || (options.scope && !same(s, options.scope)))
          throw Object.assign(Error("Аккаунт изменился. Повторите действие."), {
            code: "SESSION_CHANGED",
          });
        try {
          const result = await raw(s.serverUrl, path, {
            ...options,
            token: s.token,
          });
          if (!same(s, await stored()))
            throw Object.assign(Error("Аккаунт изменился."), {
              code: "SESSION_CHANGED",
            });
          return result;
        } catch (e) {
          if (
            ["UNAUTHENTICATED", "FORBIDDEN"].includes(e.code) &&
            same(s, await stored())
          )
            await serial(clear);
          throw e;
        }
      },
      async decks() {
        const scope = await this.scope(),
          items = [];
        let cursor = null;
        do {
          const page = await this.request(
            "/api/v1/decks?limit=100" +
              (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""),
            { scope },
          );
          items.push(...page.items);
          cursor = page.next_cursor;
        } while (cursor);
        return items;
      },
    };
  }
  return { create, serverOrigin, marker };
})();
