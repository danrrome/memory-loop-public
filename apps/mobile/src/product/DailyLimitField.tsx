import { FormField } from "../ui/FormField";
import { AppText } from "../ui/AppText";
import { useMessages } from "./i18n";
import { parseDailyLimit } from "./decks";
export function DailyLimitField({
  value,
  onChange,
  disabled = false,
}: {
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
}) {
  const t = useMessages();
  return (
    <>
      <FormField
        label={t("new_cards_per_day_9192a0")}
        value={value}
        onChangeText={onChange}
        editable={!disabled}
        keyboardType="number-pad"
        maxLength={5}
        error={
          parseDailyLimit(value) === null
            ? t("an_integer_from_0_to_10000_4eb2ce")
            : undefined
        }
      />
      <AppText muted variant="caption">
        {t("this_limit_applies_to_cards_in_this_deck_child_dec_9e0ce7")}
      </AppText>
    </>
  );
}
