import { useRouter } from "expo-router";
import { AppButton } from "../../src/ui/AppButton";
import { useMessages } from "../../src/product/i18n";
import { Screen } from "../../src/ui/Screen";
import { PackPicker } from "../../src/starter/PackPicker";
export default function Starter() {
  const t = useMessages(),
    router = useRouter();
  return (
    <Screen title={t("starter_packs_3898f2")} bottomInset>
      <PackPicker />
      <AppButton
        secondary
        label={t("back_to_decks_5cc611")}
        onPress={() => router.replace("/(tabs)/decks")}
      />
    </Screen>
  );
}
