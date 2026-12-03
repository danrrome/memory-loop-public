import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, View } from "react-native";
import { useFocusEffect } from "expo-router";
import {
  setAudioModeAsync,
  useAudioPlayer,
  useAudioPlayerStatus,
} from "expo-audio";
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
  const player = useAudioPlayer(null, {
      updateInterval: 250,
      keepAudioSessionActive: false,
    }),
    status = useAudioPlayerStatus(player),
    id = useRef(Symbol("card-audio")).current,
    focused = useRef(false),
    background = useRef(false);
  const media = usePrivateAsset(asset),
    t = useMessages(),
    [failed, setFailed] = useState(false);
  const stop = useCallback(() => {
    try {
      player.pause();
      void player.seekTo(0).catch(() => {});
    } catch {}
  }, [player]);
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
      background.current = state !== "active";
      if (state !== "active") {
        cardAudio.stop(id);
        stop();
      }
    });
    return () => sub.remove();
  }, [id, stop]);
  useEffect(() => {
    if (media.uri) {
      setFailed(false);
      try {
        player.replace({ uri: media.uri });
      } catch {
        setFailed(true);
      }
    } else stop();
  }, [player, media.uri, stop]);
  useEffect(() => {
    if (media.uri && !status.isLoaded) {
      const timer = setTimeout(() => setFailed(true), 10000);
      return () => clearTimeout(timer);
    }
  }, [media.uri, status.isLoaded]);
  async function toggle() {
    try {
      if (status.playing) {
        cardAudio.stop(id);
        stop();
        return;
      }
      await setAudioModeAsync({
        playsInSilentMode: true,
        allowsRecording: false,
        shouldPlayInBackground: false,
        interruptionMode: "doNotMix",
      });
      if (!focused.current || background.current) return;
      cardAudio.start(id, stop);
      if (status.didJustFinish) await player.seekTo(0);
      player.play();
    } catch {
      setFailed(true);
      cardAudio.stop(id);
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
          label={
            status.playing ? t("stop_audio_e25494") : t("play_audio_a23785")
          }
          loading={media.loading || (!!media.uri && !status.isLoaded)}
          disabled={!media.uri || !status.isLoaded}
          onPress={() => void toggle()}
        />
      )}
    </View>
  );
}
