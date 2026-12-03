import { useState } from "react";
import { useDecks } from "../product/DecksProvider";
import { useMessages } from "../product/i18n";
import { FormField } from "../ui/FormField";
import { Choices } from "../ui/Choices";
import { AppButton } from "../ui/AppButton";
import { AppText } from "../ui/AppText";
export function DeckPicker({
  value,
  onChange,
  allowAll = false,
  disabled = false,
}: {
  value: string;
  onChange: (id: string) => void;
  allowAll?: boolean;
  disabled?: boolean;
}) {
  const decks = useDecks(),
    t = useMessages(),
    [open, setOpen] = useState(false),
    [q, setQ] = useState("");
  const chosen = decks.items.find((d) => d.id === value),
    matches = decks.items.filter((d) =>
      d.path.toLowerCase().includes(q.toLowerCase()),
    );
  return (
    <>
      <AppButton
        secondary
        label={
          t("deck_f1305a") +
          (chosen?.path ||
            (allowAll ? t("whole_collection_018a13") : t("choose_88efb6")))
        }
        disabled={disabled || decks.loading}
        onPress={() => setOpen(!open)}
      />
      {decks.error ? (
        <>
          <AppText>{t("could_not_load_decks_90655d")}</AppText>
          <AppButton
            secondary
            label={t("reload_decks_bfe2bc")}
            onPress={() => void decks.refresh()}
          />
        </>
      ) : null}
      {open ? (
        <>
          <FormField
            label={t("find_a_deck_df7544")}
            value={q}
            onChangeText={setQ}
            editable={!disabled}
          />
          <Choices
            label={t("deck_10d836")}
            selected={[value]}
            disabled={disabled}
            onChange={(id) => {
              onChange(id);
              setOpen(false);
            }}
            options={[
              ...(allowAll
                ? [{ value: "", label: t("whole_collection_018a13") }]
                : []),
              ...matches
                .slice(0, 100)
                .map((d) => ({ value: d.id, label: d.path })),
            ]}
          />
          {matches.length > 100 ? (
            <AppText muted>
              {t("refine_your_search_first_100_shown_13964f")}
            </AppText>
          ) : null}
        </>
      ) : null}
    </>
  );
}
