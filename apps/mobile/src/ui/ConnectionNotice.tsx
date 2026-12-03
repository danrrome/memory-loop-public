import { CacheNotice } from "../cache/CacheNotice";
import { useAuthSession } from "../auth/AuthSessionProvider";
import { useMessages } from "../product/i18n";
import { useServerConnection } from "../api/ServerConnection";
import { LoadingState } from "./LoadingState";
import { ErrorState } from "./ErrorState";
import { isPersonal } from "../personal/edition";
export function ConnectionNotice() {
  const t = useMessages();
  const { state, retry } = useServerConnection();
  const auth = useAuthSession();
  if (isPersonal) return null;
  if (auth.profile) return <CacheNotice />;
  if (state === "loading")
    return <LoadingState label={t("connecting_1c1762")} />;
  if (state === "failed")
    return <ErrorState title={t("no_connection_4665bc")} onRetry={retry} />;
  return null;
}
