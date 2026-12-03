import { useState } from "react";
import { AppButton } from "../ui/AppButton";
import { AppText } from "../ui/AppText";
import { FormField } from "../ui/FormField";
import { Choices } from "../ui/Choices";
import { useMessages } from "./i18n";
import type { Deck } from "./decks";
export function ParentPicker({
  items,
  selected,
  onChange,
  disabled = false,
}: {
  items: Deck[];
  selected: string;
  onChange: (id: string) => void;
  disabled?: boolean;
}) {
  const t = useMessages(),
    [open, setOpen] = useState(false),
    [search, setSearch] = useState("");
  const selectedDeck = items.find((deck) => deck.id === selected);
  const matches = items
    .filter((deck) =>
      deck.path.toLowerCase().includes(search.trim().toLowerCase()),
    )
    .sort((a, b) => a.path.localeCompare(b.path));
  return (
    <>
      <AppText>
        {t("parent_deck_eabd68")}: {selectedDeck?.path || t("no_parent_6dfc16")}
      </AppText>
      <AppButton
        secondary
        label={t("choose_parent_036599")}
        disabled={disabled}
        onPress={() => setOpen(!open)}
      />
      {open ? (
        <>
          <FormField
            label={t("find_a_deck_df7544")}
            value={search}
            onChangeText={setSearch}
            editable={!disabled}
          />
          <Choices
            label={t("place_in_8bfa3d")}
            selected={[selected]}
            onChange={(id) => {
              onChange(id);
              setOpen(false);
            }}
            disabled={disabled}
            options={[
              { value: "", label: t("no_parent_6dfc16") },
              ...matches
                .slice(0, 100)
                .map((deck) => ({ value: deck.id, label: deck.path })),
            ]}
          />
          {matches.length > 100 ? (
            <AppText muted>
              {t("refine_your_search_first_100_shown_b7d24b")}
            </AppText>
          ) : null}
        </>
      ) : null}
    </>
  );
}
