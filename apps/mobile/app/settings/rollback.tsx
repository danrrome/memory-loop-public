import { useCallback, useRef, useState } from "react";
import { AppState, StyleSheet, View } from "react-native";
import { Redirect, useFocusEffect, useRouter } from "expo-router";
import { isPersonal } from "../../src/personal/edition";
import { personalClient } from "../../src/personal/runtime";
import { localOwner } from "../../src/personal/collection";
import type { RollbackState } from "../../src/personal/schedule-rollback";
import { getPendingReviewStore } from "../../src/study/pending-instance";
import { localeFor } from "../../src/locales/messages";
import { useMessages } from "../../src/product/i18n";
import { Screen } from "../../src/ui/Screen";
import { Panel } from "../../src/ui/Panel";
import { AppText } from "../../src/ui/AppText";
import { AppButton } from "../../src/ui/AppButton";
import { colors, spacing } from "../../src/ui/theme";

const stages = { due: "due_28c990", learn: "learn_8ca3fa", new: "new_33db87" } as const;
const statusText = { started: "rollback_started", current: "rollback_current", pending: "rollback_pending",
  done: "rollback_done", changed: "rollback_changed", failed: "rollback_failed" } as const;
const pending = async () => !!await getPendingReviewStore().read(localOwner);

export default function RollbackScreen() {
  // A direct link in Service must never open a Personal database.
  return isPersonal ? <LocalRollback /> : <Redirect href="/(tabs)/profile" />;
}

function LocalRollback() {
  const t = useMessages(), router = useRouter();
  const [state, setState] = useState<RollbackState | {status:"failed"} | null>(null);
  const [confirm, setConfirm] = useState(false), [saving, setSaving] = useState(false);
  const busy = useRef(false), revision = useRef(0);
  const refresh = useCallback(async () => {
    if (busy.current) return;
    const request = ++revision.current;
    setState(null); setConfirm(false);
    try {
      const value = await personalClient().collection.rollbackPreview(pending);
      if (revision.current === request) setState(value);
    } catch { if (revision.current === request) setState({status:"failed"}); }
  }, []);
  useFocusEffect(useCallback(() => {
    void refresh();
    const sub = AppState.addEventListener("change", value => { if (value === "active") void refresh(); });
    return () => { revision.current++; sub.remove(); };
  }, [refresh]));

  async function apply() {
    if (!confirm || busy.current || state?.status !== "ready") return;
    // A synchronous lock also catches two taps before React re-renders.
    busy.current = true; setSaving(true);
    try {
      setState(await personalClient().collection.rollbackSchedule(state.token, pending));
    } catch {
      // A lost acknowledgement may mean the journal already committed.
      // Refresh reads that receipt before offering another confirmation.
      setState({ status:"failed" });
    } finally {
      busy.current = false; setSaving(false); setConfirm(false);
    }
  }

  return <Screen title={t("rollback_title")} bottomInset>
    {!state ? <AppText muted>{t("rollback_loading")}</AppText> : state.status === "ready" ? <>
      <View style={styles.line}>
        <AppText muted style={styles.label}>{t("rollback_missed")}</AppText>
        <AppText variant="heading" style={styles.accent}>{t.number(state.days)}</AppText>
      </View>
      <AppText>{t("rollback_date", { date: new Intl.DateTimeFormat(localeFor(t.language), {
        day:"numeric", month:"long", year:"numeric", timeZone:"UTC",
      }).format(new Date(state.from + "T00:00:00Z")) })}</AppText>
      {state.groups.map(group => <Panel key={group.name} style={styles.panel}>
        <AppText variant="heading">{group.name}</AppText>
        <View style={styles.line}>
          <View style={styles.label}/>
          <AppText muted variant="caption" style={styles.cell}>{t("rollback_before")}</AppText>
          <AppText variant="caption" style={[styles.cell,styles.accent]}>{t("rollback_after")}</AppText>
        </View>
        {(["due","learn","new"] as const).map(stage => <View key={stage} style={styles.line}>
          <AppText style={styles.label}>{t(stages[stage])}</AppText>
          <AppText muted style={styles.cell}>{t.number(group.before[stage])}</AppText>
          <AppText style={[styles.cell,styles.accent]}>{t.number(group.after[stage])}</AppText>
        </View>)}
      </Panel>)}
      <AppText muted variant="caption">{t("rollback_scope")}</AppText>
      {confirm && <AppText>{t("rollback_protect")}</AppText>}
      {confirm ? <AppButton key="confirm" testID="rollback-confirm" loading={saving}
        label={t(saving ? "rollback_saving" : "rollback_confirm")} onPress={() => void apply()} />
        : <AppButton key="review" testID="rollback-review" label={t("rollback_apply")} onPress={() => setConfirm(true)} />}
    </> : <>
      <AppText accessibilityLiveRegion="polite">{t(statusText[state.status])}</AppText>
      {state.status === "done" && <AppButton label={t("rollback_decks")} onPress={() => router.replace("/(tabs)/decks")} />}
      {["changed","failed","pending"].includes(state.status) &&
        <AppButton label={t("rollback_check")} onPress={() => void refresh()} />}
    </>}
    <AppButton secondary disabled={saving} label={t(confirm ? "rollback_cancel" : "rollback_back")}
      onPress={() => confirm ? setConfirm(false) : router.replace("/(tabs)/profile")} />
  </Screen>;
}

const styles = StyleSheet.create({
  line: { flexDirection:"row", alignItems:"center", gap:spacing.sm },
  panel: { padding:spacing.md, gap:spacing.sm },
  label: { flex:1.7 },
  cell: { flex:1, textAlign:"right", fontVariant:["tabular-nums"] },
  accent: { color:colors.accent, fontWeight:"600" },
});
