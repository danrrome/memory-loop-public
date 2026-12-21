import { useAuthSession } from "../../src/auth/AuthSessionProvider";
import { useState, useEffect } from "react";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useStudy } from "../../src/study/useStudy";
import { GradeButtons } from "../../src/study/GradeButtons";
import { Screen } from "../../src/ui/Screen";
import { AppButton } from "../../src/ui/AppButton";
import { AppText } from "../../src/ui/AppText";
import { Pressable, type TextInput } from "react-native";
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
    back = state.status === "back" || state.status === 'answered',
    shown = state.status === "front" || back,
    presentation = state.revealedAnswer || card?.presentation,
    fontSize = 18;
  useEffect(()=>setTypingReady(false),[card?.id,state.status]);
  return (
    <Screen keyboardAware keyboardTarget={focusedInput} compact title={t("study_103d67")} bottomInset actions={<Pressable accessibilityRole="button" disabled={state.status==='saving'} onPress={()=>router.replace({pathname:'/decks/[id]',params:{id:deck_id}})}><AppText style={{color:colors.accent,fontSize:14}}>← {t("decks_a7f1e0")}</AppText></Pressable>} footer={
      state.status==='answered' ? <AppButton label={t('typing_continue')} onPress={()=>void controller?.load()}/> :
      card && state.status==='front' ? card.template_key==='english_typing' ? <AppButton label={t('typing_unknown')} secondary disabled={auth.status!=='signed-in'||typingReady} onPress={()=>void controller?.gradeTyping('',true)}/> : <AppButton label={t("show_answer_94f8d5")} onPress={()=>controller?.reveal()}/> :
      card && state.status==='back' ? <GradeButtons options={card.grade_options} disabled={auth.status!=='signed-in'} onGrade={rating=>void controller?.grade(rating)}/> : null
    }>
      {presentation && shown ? (
        <>
          <StudyImageCard.Provider value={isPersonal && presentation.note_type === "english_context" ? presentation.card_id : null}>
            <CardContainer
              key={owner + ":" + presentation.card_id + ":" + back}
              side={presentation[back ? "back" : "front"]}
              templateLabel={card?.template_key.replace("english_", "").replace("japanese_", "").toUpperCase()}
              noteType={presentation.note_type}
              fontSize={fontSize}
            />
          </StudyImageCard.Provider>
          {state.status==='answered' ? null : card?.template_key==='english_typing' ? <TypingAnswer onFocusChange={setFocusedInput} key={owner+':'+card.id} answer={card.presentation.typing!.answer} disabled={auth.status!=='signed-in'} error={state.error} onReady={setTypingReady} onAnswer={async text=>{await controller?.gradeTyping(text,false)}}/> : null}

        </>
      ) : null}
      {state.status==='answered' && !presentation ? <AppText>{t('typing_unavailable')}</AppText> : null}
      {state.status === "loading" || state.status === "saving" ? (
        <AppText muted>
          {state.status === "saving"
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
      {state.status === "conflict" ? (
        <>
          <AppText>
            {t("the_card_changed_or_is_no_longer_available_for_rev_4067f3")}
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
          <AppButton
            secondary
            label={t("refresh_queue_3a98c2")}
            onPress={() => void controller?.load()}
          />
        </>
      ) : null}
    </Screen>
  );
}
