import { Choices } from "../../src/ui/Choices";
import { useCallback, useRef, useState } from "react";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useAuthSession } from "../../src/auth/AuthSessionProvider";
import { ProductApiFailure } from "../../src/api/authenticated-client";
import { Screen } from "../../src/ui/Screen";
import { AppText } from "../../src/ui/AppText";
import { AppButton } from "../../src/ui/AppButton";
import { CardContainer } from "../../src/cards/CardContainer";
import { isPresentation } from "../../src/cards/validate";
import type { CardPresentation } from "../../src/cards/types";
import { useMessages, failureText } from "../../src/product/i18n";
type Page = { items: Array<{ id: string }>; next_cursor: string | null };
function isPage(v: unknown): v is Page {
  const p = v as Page;
  return (
    !!p &&
    Array.isArray(p.items) &&
    p.items.length <= 1 &&
    p.items.every((c) => c && /^[1-9]\d*$/.test(c.id)) &&
    (p.next_cursor === null || typeof p.next_cursor === "string")
  );
}
export default function CardPreview() {
  const { deck_id, include_children, card_id, note_id } = useLocalSearchParams<{
      deck_id: string;
      include_children: string;
      card_id?: string;
      note_id?: string;
    }>(),
    auth = useAuthSession(),
    owner = auth.profile?.id,
    t = useMessages(),
    router = useRouter();
  const [card, setCard] = useState<CardPresentation | null>(null),
    [side, setSide] = useState<"front" | "back">("front"),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<string | null>(null),
    [loaded, setLoaded] = useState(false),
    [cursor, setCursor] = useState<string | null>(null);
  const generation = useRef(0);
  const [textSize, setTextSize] = useState("normal");
  const fontSize =
    textSize === "large" ? 22 : textSize === "extra-large" ? 26 : 18;
  const load = useCallback(
    async (next: string | null) => {
      if (!auth.api || !owner) return;
      const revision = ++generation.current;
      setBusy(true);
      setError(null);
      setCard(null);
      setSide("front");
      try {
        if (!/^[1-9]\d*$/.test(deck_id))
          throw new ProductApiFailure("INVALID_REQUEST");
        if (card_id && !/^[1-9]\d*$/.test(card_id))
          throw new ProductApiFailure("INVALID_REQUEST");
        const page = card_id
          ? { items: [{ id: card_id }], next_cursor: null }
          : await auth.api.read(
              owner,
              `/cards?limit=1&deck_id=${deck_id}&include_children=${include_children === "true"}` +
                (next ? "&cursor=" + encodeURIComponent(next) : ""),
              isPage,
            );
        const presentation = page.items.length
          ? await auth.api.read(
              owner,
              "/cards/" + page.items[0].id + "/presentation",
              isPresentation,
              {
                onCached: (entry) => {
                  if (revision === generation.current) {
                    setCard(entry.value);
                    setLoaded(true);
                  }
                },
              },
            )
          : null;
        if (revision === generation.current) {
          setCard(presentation);
          setCursor(page.next_cursor);
          setLoaded(true);
        }
      } catch (e) {
        if (revision === generation.current) {
          setCard(null);
          setError(e instanceof ProductApiFailure ? e.code : "SERVER");
        }
      } finally {
        if (revision === generation.current) setBusy(false);
      }
    },
    [auth.api, owner, deck_id, include_children, card_id, auth.refreshEpoch],
  );
  useFocusEffect(
    useCallback(() => {
      void load(null);
      return () => {
        generation.current++;
      };
    }, [load]),
  );
  return (
    <Screen
      title={t("card_preview_b265eb")}
      description={t("preview_does_not_change_the_schedule_0519ef")}
      bottomInset
    >
      <Choices
        label={t("text_size_f2bd60")}
        selected={[textSize]}
        onChange={setTextSize}
        options={[
          { value: "normal", label: t("normal_3c07a9") },
          { value: "large", label: t("large_fa9a27") },
          { value: "extra-large", label: t("extra_large_ad9030") },
        ]}
      />
      {card ? (
        <>
          <AppText muted variant="caption">
            {card.template_key.toUpperCase().replace("ENGLISH_", "")}{card.automaticity!==undefined ? " · "+card.automaticity+"/10" : ""}
          </AppText>
          <CardContainer
            key={owner + ":" + card.card_id + ":" + side}
            side={card[side]}
            noteType={card.note_type}
            fontSize={fontSize}
          />
          <AppButton
            label={
              side === "front" ? t("back_side_23d04f") : t("front_side_a1d92d")
            }
            onPress={() => setSide(side === "front" ? "back" : "front")}
          />
        </>
      ) : null}
      {loaded && !card && !error ? (
        <AppText>{t("no_cards_in_this_scope_yet_bab8dc")}</AppText>
      ) : null}
      {error ? <AppText>{failureText(error, t)}</AppText> : null}
      <AppButton
        secondary
        label={
          cursor && card ? t("next_card_6a25b1") : t("restart_preview_bfb689")
        }
        loading={busy}
        onPress={() => void load(cursor && card ? cursor : null)}
      />
      <AppButton
        secondary
        label={note_id ? t("back_to_note_39a15c") : t("back_to_deck_2a79ca")}
        onPress={() =>
          note_id
            ? router.replace({
                pathname: "/notes/[id]",
                params: { id: note_id },
              })
            : router.replace({
                pathname: "/decks/[id]",
                params: { id: deck_id },
              })
        }
      />
    </Screen>
  );
}
