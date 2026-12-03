import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { cardAudio } from "./audio-coordinator";
import { usePrivateAsset } from "./usePrivateAsset";
import type { AssetNode } from "./types";
import { useMessages } from "../product/i18n";
import { AppButton } from "../ui/AppButton";
import { AppText } from "../ui/AppText";
export function PrivateAudio({
  asset,
}: {
  asset: Extract<AssetNode, { type: "audio" }>;
}) {
  const player = useMemo(() => new Audio(), []),
    id = useRef(Symbol("card-audio")).current,
    focused = useRef(false);
  const [ready, setReady] = useState(false),
    [playing, setPlaying] = useState(false),
    [failed, setFailed] = useState(false),
    t = useMessages();
  const stop = useCallback(() => {
    player.pause();
    try {
      player.currentTime = 0;
    } catch {}
    setPlaying(false);
  }, [player]);
  useEffect(
    () => () => {
      cardAudio.stop(id);
      player.pause();
      player.removeAttribute("src");
      player.load();
    },
    [player, id],
  );
  const media = usePrivateAsset(asset);
  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      return () => {
        focused.current = false;
        cardAudio.stop(id);
        stop();
      };
    }, [id, stop]),
  );
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      if (state !== "active") {
        cardAudio.stop(id);
        stop();
      }
    });
    return () => sub.remove();
  }, [id, stop]);
  useEffect(() => {
    const loaded = () => setReady(true),
      play = () => setPlaying(true),
      pause = () => setPlaying(false),
      error = () => setFailed(true);
    player.addEventListener("canplay", loaded);
    player.addEventListener("play", play);
    player.addEventListener("pause", pause);
    player.addEventListener("ended", pause);
    player.addEventListener("error", error);
    return () => {
      player.removeEventListener("canplay", loaded);
      player.removeEventListener("play", play);
      player.removeEventListener("pause", pause);
      player.removeEventListener("ended", pause);
      player.removeEventListener("error", error);
    };
  }, [player]);
  useEffect(() => {
    stop();
    setReady(false);
    setFailed(false);
    if (media.uri) {
      player.src = media.uri;
      player.load();
    }
  }, [player, media.uri, stop]);
  async function toggle() {
    if (playing) {
      cardAudio.stop(id);
      stop();
      return;
    }
    cardAudio.start(id, stop);
    try {
      await player.play();
    } catch (e) {
      cardAudio.stop(id);
      if (
        focused.current &&
        !(e instanceof DOMException && e.name === "AbortError")
      )
        setFailed(true);
    }
  }
  const label =
    asset.label === "sentence"
      ? t("sentence_ac8e3c")
      : t("pronunciation_1ab1a3");
  return (
    <View style={{ gap: 8 }}>
      <AppText muted variant="caption">
        {label}
        {asset.ai_generated ? t("ai_generated_voice_663352") : ""}
      </AppText>
      {failed || media.error ? (
        <AppButton
          secondary
          label={t("retry_audio_8ed163")}
          onPress={() => {
            setFailed(false);
            void media.retry();
          }}
        />
      ) : (
        <AppButton
          secondary
          label={playing ? t("stop_audio_e25494") : t("play_audio_a23785")}
          loading={media.loading || (!!media.uri && !ready)}
          disabled={!media.uri || !ready}
          onPress={() => void toggle()}
        />
      )}
    </View>
  );
}
