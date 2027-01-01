import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import { useFocusEffect } from "expo-router";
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
  const player = useMemo(() => new Audio(), []),
    id = useRef(Symbol("card-audio")).current,
    focused = useRef(false);
  const [ready, setReady] = useState(false),
    [playing, setPlaying] = useState(false),
    [failed, setFailed] = useState(false);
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
  const media = usePrivateAsset(asset,preview);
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
      // Setting the absolute rate after loading also covers repeated plays.
      player.preservesPitch = true;
      player.playbackRate = pronunciationRate(isPersonal, asset.label);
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
  return (
    <CardAudioButton
      playing={playing}
      loading={media.loading || (!!media.uri && !ready)}
      disabled={!media.uri || !ready}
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
