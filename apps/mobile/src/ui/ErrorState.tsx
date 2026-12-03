import { useMessages } from "../product/i18n";
import { AppButton } from "./AppButton";
import { AppText } from "./AppText";
import { Panel } from "./Panel";
export function ErrorState({
  onRetry,
  title,
  message,
}: {
  onRetry: () => void;
  title?: string;
  message?: string;
}) {
  const t = useMessages();
  return (
    <Panel accessibilityLiveRegion="polite">
      <AppText variant="heading">{title || t("could_not_load_7e55a5")}</AppText>
      <AppText muted>
        {message || t("check_the_connection_and_try_again_12595e")}
      </AppText>
      <AppButton label={t("retry_70466e")} onPress={onRetry} />
    </Panel>
  );
}
