import { Linking, View } from "react-native";
import { AppText } from "../ui/AppText";
import { useMessages } from "../product/i18n";

/** Show actual research links beside the generated preview, not on study cards.
 * Reject arbitrary job-result values before handing a URL to Android. */
export function IllustrationSources({ sources }: { sources: unknown }) {
  const t = useMessages();
  const urls = Array.isArray(sources) ? [...new Set(sources.filter((s): s is string =>
    typeof s === "string" && s.length < 2000 && /^https?:\/\/[^\s]+$/.test(s)))].slice(0,12) : [];
  if (!urls.length) return null;
  return <View style={{gap:6}}>
    <AppText muted>{t("illustration_scene_sources")}</AppText>
    {urls.map(url=><AppText key={url} accessibilityRole="link"
      onPress={()=>void Linking.openURL(url).catch(()=>{})}>{url}</AppText>)}
  </View>;
}
