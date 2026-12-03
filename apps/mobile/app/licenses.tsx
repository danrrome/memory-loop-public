import { useMessages } from "../src/product/i18n";
import { useRouter } from "expo-router";
import { Screen } from "../src/ui/Screen";
import { AppText } from "../src/ui/AppText";
import { AppButton } from "../src/ui/AppButton";
import japanese from "../src/legal/noto-sans-jp-license.json";
import inter from "../src/legal/inter-license.json";
import navigationFonts from "../src/legal/navigation-fonts.json";
import svg from "../src/legal/react-native-svg-license.json";
import hashes from "../src/legal/noble-hashes-license.json";
export default function Licenses() {
  const t = useMessages();
  const router = useRouter();
  return (
    <Screen title={t("licenses_71e975")} bottomInset>
      <AppButton
        label={t("back_67e3d1")}
        secondary
        onPress={() => router.back()}
      />
      <AppText variant="caption">{inter.license}</AppText>
      <AppText variant="caption">
        {japanese.name + "\n" + japanese.license}
      </AppText>
      {navigationFonts.licenses.map((item) => (
        <AppText key={item.name} variant="caption">
          {item.name + "\n" + item.license}
        </AppText>
      ))}
      <AppText variant="caption">{svg.name + "\n" + svg.license}</AppText>
      <AppText variant="caption">{hashes.name + "\n" + hashes.license}</AppText>
    </Screen>
  );
}
