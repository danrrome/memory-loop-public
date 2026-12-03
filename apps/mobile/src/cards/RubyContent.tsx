import { useContext } from "react";
import { ShowRomaji } from "./LanguageContext";
import { toRomaji } from "wanakana";
import { useJapaneseFont } from "../ui/AppFonts";
import { View, type TextStyle } from "react-native";
import { AppText } from "../ui/AppText";
import { colors } from "../ui/theme";
import type { RichNode } from "./types";
export function hasRuby(nodes: RichNode[]): boolean {
  return nodes.some(
    (n) => n.type === "element" && (n.tag === "ruby" || hasRuby(n.children)),
  );
}
const plain = (nodes: RichNode[]): string =>
  nodes
    .map((n) =>
      n.type === "text"
        ? n.text
        : n.type === "element"
          ? plain(n.children)
          : "",
    )
    .join("");
export function RubyContent({
  nodes,
  fontSize,
}: {
  nodes: RichNode[];
  fontSize: number;
}) {
  const fontFamily = useJapaneseFont(), showRomaji = useContext(ShowRomaji);
  const fragments: Array<{ base: string; reading?: string; roman?: string; style: TextStyle }> =
    [];
  function flatten(list: RichNode[], style: TextStyle = {}) {
    for (const n of list) {
      if (n.type === "text") fragments.push({ base: n.text, style });
      else if (n.type === "element") {
        if (n.tag === "ruby") {
          const readings = n.children.filter(
            (c) => c.type === "element" && c.tag === "rt",
          );
          // The server's safe ruby tree contains a reading stack: Latin text
          // and kana stay separate. Legacy ruby with kana only still works.
          const leaves = (list: RichNode[]): string[] => list.flatMap(c => c.type === "text" ? [c.text] : c.type === "element" ? leaves(c.children) : []);
          const parts = leaves(readings);
          fragments.push({
            roman: parts.filter(p=>/[a-z]/i.test(p)).join("") || toRomaji(plain(readings)),
            base: plain(n.children.filter((c) => !readings.includes(c))),
            reading: parts.filter(p=>!/[a-z]/i.test(p)).join(""),
            style,
          });
        } else
          flatten(n.children, {
            ...style,
            ...(n.tag === "strong" ? { fontWeight: "600" as const } : {}),
            ...(n.tag === "mark" ? { color: colors.learn } : {}),
          });
      }
    }
  }
  flatten(nodes);
  return (
    <View
      style={{
        flexDirection: "row",
        flexWrap: "wrap",
        alignItems: "flex-end",
        gap: 3,
        minWidth: 0,
      }}
    >
      {fragments.map((f, i) => (
        <View
          key={i}
          accessible={!!f.reading}
          accessibilityLabel={f.reading ? `${f.base}、${f.reading}` : undefined}
          style={{ maxWidth: "100%", alignItems: "center" }}
        >
          {showRomaji && f.roman ? <AppText style={{fontSize:Math.max(12,Math.round(fontSize * 0.5)),color:colors.muted}}>{f.roman}</AppText> : null}
          {f.reading ? (
            <AppText
              style={{
                fontFamily,
                fontSize: Math.max(12, Math.round(fontSize * 0.5)),
                lineHeight: Math.max(18, Math.round(fontSize * 0.7)),
                color: colors.review,
              }}
            >
              {f.reading}
            </AppText>
          ) : null}
          <AppText
            style={{
              fontSize,
              fontFamily,
              lineHeight: Math.ceil(fontSize * 1.6),
              ...f.style,
            }}
          >
            {f.base}
          </AppText>
        </View>
      ))}
    </View>
  );
}
