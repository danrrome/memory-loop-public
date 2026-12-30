import { useAuthSession } from "../../src/auth/AuthSessionProvider";
import { useState, useEffect } from "react";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useStudy } from "../../src/study/useStudy";
import { GradeButtons } from "../../src/study/GradeButtons";
import { Screen } from "../../src/ui/Screen";
import { AppButton } from "../../src/ui/AppButton";
import { AppText } from "../../src/ui/AppText";
import { Keyboard, Pressable, View, type TextInput } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { StudyEditor } from "../../src/study/StudyEditor";
import { StudyProgressBar } from "../../src/study/StudyProgressBar";
import { colors } from "../../src/ui/theme";
import { CardContainer } from "../../src/cards/CardContainer";
import { StudyImageCard } from "../../src/personal/ImageReplacementAction";
import { isPersonal } from "../../src/personal/edition";
import { useMessages } from "../../src/product/i18n";
import { completionMessage, nextDueLabel } from "../../src/study/completion";
import { TypingAnswer } from '../../src/study/TypingAnswer';
export default function Study() {
  const { deck_id, include_children } = useLocalSearchParams<{
      deck_id: string;
      include_children: string;
    }>(),
    router = useRouter(),
    t = useMessages(),
    auth = useAuthSession(),
    { state, controller, owner } = useStudy(
      deck_id,
      include_children === "true",
    ),
    [typingReady,setTypingReady] = useState(false),
    [focusedInput,setFocusedInput] = useState<TextInput|null>(null);
  const queue = state.queue,
    card = queue?.card,
    presentation = state.revealedAnswer || card?.presentation,
    waiting = state.status === "loading" || state.status === "saving",
    holding = isPersonal && waiting && !!presentation,
    back = state.status === "back" || state.status === "answered" ||
      (holding && (!!state.revealedAnswer || card?.template_key !== "english_typing")),
    shown = state.status === "front" || back || holding,
    undoId = isPersonal ? state.pending?.body.review_id ?? state.undoReviewId : undefined,
    locked = auth.status !== "signed-in" || !!state.pending || waiting || !!state.editing || !!state.undoing,
    answerLocked = state.undoing && state.undoPreview
      ? auth.status !== "signed-in" || !!state.pending || !!state.correctionQueued
      : locked,
    prepared = state.prepared?.card?.presentation;
  function undo() {
    if (!undoId || state.undoing || state.editing) return;
    Keyboard.dismiss();
    void controller?.undoLast(undoId);
  }
  // An unusually long folder write should be visible. Normal transitions
  // never flash a status label or replace the question with a loading page.
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (!isPersonal || state.undoing || (!state.pending && !holding)) return;
    const timer = setTimeout(() => setSlow(true), 3000);
    return () => clearTimeout(timer);
  }, [state.pending, holding, state.undoing]);
  useEffect(()=>setTypingReady(false),[card?.id,state.status]);
  return (
    <Screen keyboardAware keyboardTarget={focusedInput} compact title={t("study_103d67")} bottomInset
      scrollResetKey={isPersonal ? presentation?.card_id : undefined}
      belowHeader={isPersonal && shown && card ? <StudyProgressBar
        key={owner + ":" + deck_id + ":" + include_children}
        deckId={deck_id} childrenIncluded={include_children === "true"}
        state={card.state} answered={state.answered} pending={!!state.pending || !!state.undoing} /> : null}
      actions={<Pressable accessibilityRole="button" disabled={state.status==='saving' || state.undoing} onPress={()=>router.replace({pathname:'/decks/[id]',params:{id:deck_id}})}><AppText style={{color:colors.accent,fontSize:14}}>← {t("decks_a7f1e0")}</AppText></Pressable>} footer={
      state.status==='answered' ? <AppButton label={t('typing_continue')} disabled={state.undoing || (!!state.pending && !prepared)} onPress={()=>void controller?.load()}/> :
      card && state.status==='front' ? card.template_key==='english_typing' ? <AppButton label={t('typing_unknown')} secondary disabled={answerLocked||typingReady} onPress={()=>void controller?.gradeTyping('',true)}/> : <AppButton label={t("show_answer_94f8d5")} disabled={state.undoing} onPress={()=>controller?.reveal()}/> :
      card && (state.status==='back' || (holding && back && !state.revealedAnswer)) ? <GradeButtons options={card.grade_options} disabled={answerLocked} onGrade={rating=>void controller?.grade(rating)}/> : null
    }>
      {presentation && shown ? (
        <>
          {/* A stable key promotes the prepared front without unmounting its
              media hooks. The hidden view has no accessible or touch targets. */}
          {[presentation, prepared].map((item, index) => {
            if (!item) return null;
            const hidden = index !== 0, side = !hidden && back ? "back" : "front";
            return <View key={owner + ":" + item.card_id + ":" + side}
              style={hidden ? { display: "none" } : undefined} pointerEvents={hidden ? "none" : "auto"}
              accessibilityElementsHidden={hidden} importantForAccessibility={hidden ? "no-hide-descendants" : "auto"}>
              <StudyImageCard.Provider value={isPersonal && item.note_type === "english_context" ? item.card_id : null}>
                <CardContainer side={item[side]} noteType={item.note_type} fontSize={18}
                  automaticity={item.automaticity}
                  templateLabel={item.template_key.replace("english_", "").replace("japanese_", "").toUpperCase()} />
              </StudyImageCard.Provider>
              {/* The arrow belongs to the last answer, never the hidden
                  look-ahead card. Keep its touch target separate from Edit. */}
              {undoId && !hidden && (!waiting || !!state.pending) ? (
                <Pressable key={undoId} testID="study-undo" accessibilityRole="button"
                  accessibilityLabel={t("study_undo")} accessibilityState={{ busy: !!state.undoing }}
                  disabled={!!state.undoing || !!state.editing} onPress={undo}
                  style={({ pressed }) => ({ position: "absolute", top: 0, right: 44,
                    width: 44, height: 44, justifyContent: "center", alignItems: "center",
                    opacity: pressed ? 1 : 0.92 })}>
                  <Ionicons name="arrow-undo-outline" size={19} color={state.undoing ? colors.muted : colors.accent} />
                </Pressable>
              ) : null}
              {/* Keep the template label centred. The small pencil has a
                  larger touch target and appears only on the visible card. */}
              {isPersonal && !hidden && card && item.card_id === card.id ? (
                <Pressable testID="study-edit-card" accessibilityRole="button" accessibilityLabel={t("study_edit")}
                  disabled={locked} accessibilityState={{ disabled: locked }}
                  onPress={() => { Keyboard.dismiss(); controller?.beginEdit(); }}
                  style={({ pressed }) => ({ position: "absolute", top: 0, right: 2,
                    width: 44, height: 44, justifyContent: "center", alignItems: "center",
                    opacity: locked ? 0.35 : pressed ? 1 : 0.82 })}>
                  <Ionicons name="pencil-outline" size={17} color={colors.muted} />
                </Pressable>
              ) : null}
            </View>;
          })}
          {!back && card?.template_key==='english_typing' ? <TypingAnswer onFocusChange={setFocusedInput} key={owner+':'+card.id+':'+card.version+':'+card.presentation.typing!.answer} answer={card.presentation.typing!.answer} hints={card.presentation.typing!.hints} disabled={answerLocked} error={state.error} onReady={setTypingReady} onAnswer={async text=>{await controller?.gradeTyping(text,false)}}/> : null}
          {isPersonal && state.editing && card && controller ? <StudyEditor key={card.id}
            card={card} finish={result => controller.finishEdit(result)} /> : null}

        </>
      ) : null}
      {state.status==='answered' && !presentation ? <AppText>{t('typing_unavailable')}</AppText> : null}
      {(waiting && !holding) || (slow && shown && (!!state.pending || holding)) ? (
        <AppText muted>
          {state.pending
            ? t("saving_answer_57c316")
            : t("loading_question_43e7b2")}
        </AppText>
      ) : null}
      {state.status === "uncertain" ? (
        <>
          <AppText>
            {t("no_confirmation_received_your_grade_is_kept_for_a__7410b7")}
          </AppText>
          <AppButton
            secondary
            label={t("check_result_44e5b2")}
            onPress={() => void controller?.recover()}
          />
          <AppButton
            label={t("retry_answer_162b85")}
            disabled={auth.status !== "signed-in"}
            onPress={() => void controller?.send()}
          />
        </>
      ) : null}
      {state.status === "undo-error" ? (
        <>
          <AppText accessibilityRole="alert">{t("study_undo_unconfirmed")}</AppText>
          <AppButton label={t("study_undo_retry")} disabled={state.undoing} onPress={undo} />
        </>
      ) : null}
      {state.status === "conflict" ? (
        <>
          <AppText>
            {t(state.error === "UNDO_STALE" ? "study_undo_stale" : "the_card_changed_or_is_no_longer_available_for_rev_4067f3")}
          </AppText>
          <AppButton
            label={t("load_current_question_f79ba9")}
            onPress={() => void controller?.load()}
          />
        </>
      ) : null}
      {state.status === "error" || state.status === "complete" ? (
        <>
          <AppText>
            {state.status === "complete"
              ? queue
                ? completionMessage(queue, t)
                : t("no_cards_available_now_af9f9f")
              : t("could_not_load_the_study_session_d09a1e")}
          </AppText>
          {state.status === "complete" && queue?.next_due_at ? (
            <AppText muted>
              {t("next_card_ebbf29")}: {nextDueLabel(queue, t("en_95fa81"))} ·{" "}
              {queue.study_time_zone}
            </AppText>
          ) : null}
          {undoId ? <AppButton secondary label={t("study_undo")} disabled={state.undoing} onPress={undo} /> : null}
          <AppButton
            secondary
            disabled={state.undoing}
            label={t("refresh_queue_3a98c2")}
            onPress={() => void controller?.load()}
          />
        </>
      ) : null}
    </Screen>
  );
}
