import { useMessages } from "../src/product/i18n";
import { useState } from "react";
import { Redirect, useRouter } from "expo-router";
import { Screen } from "../src/ui/Screen";
import { FormField } from "../src/ui/FormField";
import { AppButton } from "../src/ui/AppButton";
import { Panel } from "../src/ui/Panel";
import { LoadingState } from "../src/ui/LoadingState";
import { ErrorState } from "../src/ui/ErrorState";

/** Локальная галерея разработки не доступна в release и не сохраняет ввод. */
export default function ComponentPreview() {
  const t = useMessages();
  const router = useRouter();
  const [name, setName] = useState("");
  const [failed, setFailed] = useState(true);
  if (!__DEV__) return <Redirect href="/(tabs)/decks" />;
  return (
    <Screen title={t("form_preview_dee728")} bottomInset>
      <AppButton
        label={t("back_67e3d1")}
        secondary
        onPress={() => router.back()}
      />
      {failed ? (
        <ErrorState onRetry={() => setFailed(false)} />
      ) : (
        <LoadingState />
      )}
      <Panel>
        <FormField
          label={t("name_47d8a9")}
          value={name}
          onChangeText={setName}
          autoComplete="name"
        />
      </Panel>
      {Array.from({ length: 8 }, (_, index) => (
        <FormField
          key={index}
          label={t("field_0c7716") + (index + 1)}
          placeholder={t("enter_text_ebf68b")}
          returnKeyType="next"
        />
      ))}
      <FormField
        label={t("last_field_dc169d")}
        placeholder={t("the_button_should_remain_accessible_89dda6")}
        returnKeyType="done"
      />
      <AppButton label={t("clear_229339")} onPress={() => setName("")} />
    </Screen>
  );
}
