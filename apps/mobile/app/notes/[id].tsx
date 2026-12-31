import { PersonalCardEditor } from "../../src/personal/PersonalCardEditor";
import { AddMeaning } from "../../src/notes/AddMeaning";
import { isPersonal } from "../../src/personal/edition";
import { useState } from "react";
import { PersonalImagePanel } from "../../src/personal/PersonalImagePanel";
import {RepairScreenshot} from "../../src/notes/RepairScreenshot";
import { useLocalSearchParams, useRouter } from "expo-router";
import { GenerateMedia } from "../../src/jobs/GenerateMedia";
import { useMessages } from "../../src/product/i18n";
import { useDecks } from "../../src/product/DecksProvider";
import { useNote } from "../../src/notes/useNote";
import { templateLabel } from "../../src/notes/types";
import { Screen } from "../../src/ui/Screen";
import { AppText } from "../../src/ui/AppText";
import { AppButton } from "../../src/ui/AppButton";
import { Panel } from "../../src/ui/Panel";
import { fieldLabel } from "../../src/notes/fields";
export default function NoteDetail() {
  const { id, from, sense } = useLocalSearchParams<{ id: string; from?: string; sense?:string }>(),
    remote = useNote(id),
    t = useMessages(),
    router = useRouter(),
    decks = useDecks();
  const note = remote.note;
  const senseIndex=sense===undefined ? undefined : Number(sense);
  const fromList = isPersonal && from === "replacements";
  const [savedId, setSavedId] = useState("");
  const backToList = () => router.canGoBack() ? router.back() : router.replace("/notes/replacements");
  if (isPersonal && !fromList && from!=="actions" && note)
    return <PersonalCardEditor key={note.id+":"+note.version} note={note}/>;
  return (
    <Screen title={t(isPersonal ? (fromList ? "personal_image_title" : from==="actions" ? "editor_actions" : "editor_card") : "note_aa3c8a")} bottomInset>
      {fromList ? <AppButton secondary compact label={t("image_list_return")} onPress={backToList} /> : null}
      {note ? (
        <>
          <AppText variant="heading">
            {note.fields.word || note.fields.Expression}
          </AppText>
          {!isPersonal ? <RepairScreenshot note={note}/> : null}
          {!isPersonal && !note.inactive_reason ? <GenerateMedia note={note} /> : null}
          {fromList && senseIndex===undefined && note.display_fields?.sentence ? <AppText>{note.display_fields.sentence}</AppText> : null}
          {fromList && savedId === note.id ? <AppText accessibilityLiveRegion="polite">{t("image_replacement_saved")}</AppText> : null}
          {isPersonal ? <PersonalImagePanel key={note.id+":"+sense+":"+note.version} senseIndex={senseIndex} note={note} onSaved={() => {
            setSavedId(note.id);
            void remote.refresh();
          }}/> : null}
          <AppText muted>
            {decks.items.find((d) => d.id === note.deck_id)?.path}
          </AppText>
          {!isPersonal ? <AppButton
            label={t("edit_note_ca5bc8")}
            onPress={() =>
              router.push({
                pathname: "/notes/[id]/edit",
                params: { id: note.id },
              })
            }
          /> : null}
          <AppButton
            secondary
            label={t("move_note_14e8e0")}
            onPress={() =>
              router.push({
                pathname: "/notes/[id]/move",
                params: { id: note.id },
              })
            }
          />
          <AppButton
            secondary
            label={t("delete_note_39c5f3")}
            onPress={() =>
              router.push({
                pathname: "/notes/[id]/delete",
                params: { id: note.id },
              })
            }
          />
          {!isPersonal ? <>
          <AppText muted>
            {t("note_changes_apply_to_all_its_cards_preview_does_n_f57af5")}
          </AppText>
          {Object.entries(note.display_fields || {})
            .filter(([, value]) => value)
            .map(([key, value]) => (
              <Panel key={key}>
                <AppText muted variant="caption">
                  {fieldLabel(key, t)}
                </AppText>
                <AppText selectable>{value}</AppText>
              </Panel>
            ))}
          </> : null}
          <AppText variant="heading">
            {t("related_cards_dfab0a")} · {remote.cards.length}
          </AppText>
          {isPersonal && note.note_type==="english_context" ? <AddMeaning note={note} afterSave={()=>void remote.refresh()}/> : null}
          {remote.cards.map((card) => (
            <Panel key={card.id}>
              <AppText>{templateLabel(card.template_ord)}{card.automaticity!==undefined ? " · "+card.automaticity+"/10":""}</AppText>
              {card.study_meaning ? <AppText muted>{card.study_meaning}</AppText> : null}
              <AppButton
                secondary
                label={
                  t("preview_bde9e5") + " " + templateLabel(card.template_ord)
                }
                onPress={() =>
                  router.push({
                    pathname: "/cards/preview",
                    params: {
                      card_id: card.id,
                      note_id: note.id,
                      deck_id: note.deck_id,
                    },
                  })
                }
              />
            </Panel>
          ))}
        </>
      ) : null}
      {remote.error ? (
        <AppText>
          {remote.error === "NOT_FOUND"
            ? t("this_note_is_unavailable_e9a7b6")
            : t("could_not_load_the_note_7f2dfe")}
        </AppText>
      ) : null}
      <AppButton
        secondary
        label={t("refresh_6c317d")}
        loading={remote.busy}
        onPress={() => void remote.refresh()}
      />
      <AppButton
        secondary
        label={t(fromList ? "image_list_return" : "back_to_cards_e1c6cc")}
        onPress={fromList ? backToList : () => router.replace("/(tabs)/library")}
      />
    </Screen>
  );
}
