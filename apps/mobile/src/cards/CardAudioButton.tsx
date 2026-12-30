import { ActivityIndicator, Pressable, StyleSheet } from "react-native";
import Svg, { Path, Rect } from "react-native-svg";
import { audioAppearance, audioButtonSize } from "./audio-appearance";
import { colors } from "../ui/theme";
import { useMessages } from "../product/i18n";

type Props = {
  playing: boolean;
  loading: boolean;
  disabled: boolean;
  failed: boolean;
  sentence: boolean;
  onToggle: () => void;
  onRetry: () => void;
};

// The native and browser players keep their own audio lifecycles. This
// button only reflects their state, so a press cannot grade a study card.
export function CardAudioButton({ playing, loading, disabled, failed, sentence, onToggle, onRetry }: Props) {
  const t = useMessages();
  // Retry must still work when a failed download leaves us without a URI.
  const busy = !failed && loading;
  const blocked = !failed && (busy || disabled);
  const { backgroundColor, borderColor, ink } = audioAppearance(playing && !failed && !busy);
  const action = failed ? t("retry_audio_8ed163") : playing ? t("stop_audio_e25494") : t("play_audio_a23785");
  return (
    <Pressable
      testID="card-audio-button"
      accessibilityRole="button"
      accessibilityLabel={sentence ? action + ", " + t("sentence_ac8e3c") : action}
      accessibilityState={{ busy, disabled: blocked }}
      disabled={blocked}
      onPress={failed ? onRetry : onToggle}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor, borderColor },
        failed && styles.failed,
        pressed && !playing && styles.pressed,
      ]}
    >
      {busy ? <ActivityIndicator size="small" color={colors.accent} /> : (
        <Svg testID="card-audio-symbol" width={30} height={30} viewBox="0 0 32 32" accessible={false}>
          {failed ? (
            <Path d="M26 12a10.5 10.5 0 1 0 .2 8M26 5v7h-7" fill="none"
              stroke={colors.danger} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" />
          ) : (
            <>
              <Path d="M4 21v-6a12 12 0 0 1 24 0v6" stroke={ink}
                strokeWidth={2.5} strokeLinecap="round" fill="none" />
              <Rect x={2.7} y={15} width={5.5} height={11} rx={2.5} fill={ink} />
              <Rect x={23.8} y={15} width={5.5} height={11} rx={2.5} fill={ink} />
              {playing
                ? <Rect x={12} y={13} width={8} height={8} rx={1.3} fill={ink} />
                : <Path d="M13 12.8Q13 11.7 14 12.3L21 16.4Q22 17 21 17.6L14 21.7Q13 22.3 13 21.2Z" fill={ink} />}
            </>
          )}
        </Svg>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    alignSelf: "center", alignItems: "center", justifyContent: "center",
    ...audioButtonSize, borderRadius: 18, borderWidth: 1,
  },
  failed: { borderColor: colors.danger },
  pressed: { backgroundColor: "#333f65" },
});
