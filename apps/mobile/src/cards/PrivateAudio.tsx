import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { useFocusEffect } from "expo-router";
import {
  setAudioModeAsync,
  useAudioPlayer,
  useAudioPlayerStatus,
} from "expo-audio";
import { cardAudio } from "./audio-coordinator";
import { isPersonal } from "../personal/edition";
import { pronunciationRate } from "./pronunciation-rate";
import { usePrivateAsset } from "./usePrivateAsset";
import type { AssetNode } from "./types";
import { CardAudioButton } from "./CardAudioButton";
export function PrivateAudio({
  asset, preview,
}: {
  preview?: Uint8Array;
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
  const media = usePrivateAsset(asset,preview),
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
      // Set pitch correction before the rate so Android keeps the same voice.
      player.shouldCorrectPitch = true;
      player.setPlaybackRate(pronunciationRate(isPersonal, asset.label));
      player.play();
    } catch {
      setFailed(true);
      cardAudio.stop(id);
    }
  }
  return (
    <CardAudioButton
      playing={status.playing}
      loading={media.loading || (!!media.uri && !status.isLoaded)}
      disabled={!media.uri || !status.isLoaded}
      failed={failed || media.error}
      sentence={asset.label === "sentence"}
      onToggle={() => void toggle()}
      onRetry={() => {
        setFailed(false);
        void media.retry();
      }}
    />
  );
}
