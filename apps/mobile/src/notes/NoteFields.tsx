import { FormField } from "../ui/FormField";
import { useMessages } from "../product/i18n";
import { fieldLabel } from "./fields";
import { englishEditable, type Draft } from "./draft";
export function NoteFields({
  value,
  onChange,
  disabled = false,
  keys = englishEditable,
}: {
  value: Draft;
  onChange: (value: Draft) => void;
  disabled?: boolean;
  keys?: readonly string[];
}) {
  const t = useMessages();
  return (
    <>
      {keys.map((key) => (
        <FormField
          key={key}
          label={fieldLabel(key, t)}
          value={value[key] || ""}
          onChangeText={(text) => onChange({ ...value, [key]: text })}
          editable={!disabled}
          maxLength={key === "word" ? 200 : 16384}
          multiline={
            ![
              "word",
              "transcription",
              "source",
              "Expression",
              "ExpressionReading",
            ].includes(key)
          }
          style={
            ![
              "word",
              "transcription",
              "source",
              "Expression",
              "ExpressionReading",
            ].includes(key)
              ? { minHeight: 96, textAlignVertical: "top" }
              : undefined
          }
          autoCapitalize={key === "word" ? "none" : "sentences"}
          autoCorrect={false}
        />
      ))}
    </>
  );
}
