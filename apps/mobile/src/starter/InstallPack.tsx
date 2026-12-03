import { useState } from "react";
import { useMutation } from "../product/useMutation";
import { useMessages, failureText } from "../product/i18n";
import { useDecks } from "../product/DecksProvider";
import { AppButton } from "../ui/AppButton";
import { AppText } from "../ui/AppText";
import {
  isInstallResult,
  type StarterPack,
  type InstallResult,
} from "./catalog";
export function InstallPack({
  pack,
  installed,
}: {
  pack: StarterPack;
  installed: boolean;
}) {
  const t = useMessages(),
    mutation = useMutation(isInstallResult),
    decks = useDecks();
  const [result, setResult] = useState<InstallResult | null>(null);
  async function install() {
    const r = await mutation.save("POST", `/starter-packs/${pack.id}/install`, {
      version: pack.version,
      sha256: pack.sha256,
    });
    if (r) {
      setResult(r);
      void decks.refresh();
    }
  }
  return (
    <>
      <AppText muted>
        {t("updates_only_add_new_words_your_text_deleted_words_a573b7")}
      </AppText>
      {result ? (
        <AppText>
          {t("words_added_999d64")}: {result.added}
        </AppText>
      ) : null}
      {mutation.error ? (
        <AppText>{failureText(mutation.error, t, mutation.uncertain)}</AppText>
      ) : null}
      <AppButton
        label={
          installed || result
            ? t("version_already_added_368a6c")
            : t("add_to_my_decks_cf9f06")
        }
        requiresConnection
        loading={mutation.busy}
        disabled={installed || !!result}
        onPress={() => void install()}
      />
    </>
  );
}
