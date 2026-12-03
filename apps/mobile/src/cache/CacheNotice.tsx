import { useEffect, useState } from "react";
import { useAuthSession } from "../auth/AuthSessionProvider";
import { AppText } from "../ui/AppText";
import { AppButton } from "../ui/AppButton";
import { useMessages } from "../product/i18n";
export function CacheNotice() {
  const auth = useAuthSession(),
    cache = auth.api?.cache,
    t = useMessages();
  const [, update] = useState(0),
    [busy, setBusy] = useState(false);
  useEffect(() => cache?.subscribe(() => update((v) => v + 1)), [cache]);
  const oldest = cache?.oldest();
  if (!auth.profile) return null;
  if (!oldest && !cache?.warning && auth.status !== "offline") return null;
  return (
    <>
      <AppText muted>
        {auth.status === "offline"
          ? t("offline_saved_data_is_read_only_grading_and_editin_8a5fe2")
          : t("showing_a_saved_copy_while_checking_for_updates_f09f03")}
      </AppText>
      {oldest ? (
        <AppText variant="caption" muted>
          {t("oldest_displayed_copy_de0f97")}: {t.dateTime(oldest)}
        </AppText>
      ) : null}
      {cache?.warning ? <AppText>{cache.warning}</AppText> : null}
      <AppButton
        secondary
        loading={busy}
        label={t("reconnect_and_refresh_91dff1")}
        onPress={() => {
          setBusy(true);
          void auth.retry().finally(() => setBusy(false));
        }}
      />
    </>
  );
}
