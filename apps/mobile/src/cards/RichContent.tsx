import { CardLanguage } from "./LanguageContext";
import { useFontFamily, useJapaneseFont } from "../ui/AppFonts";
import { hasRuby, RubyContent } from "./RubyContent";
import { PrivateAudio } from "./PrivateAudio";
import { PrivateImage } from "./PrivateImage";
import { useState, useContext, type ReactNode } from "react";
import { Linking, Text, View, type TextStyle } from "react-native";
import { AppText } from "../ui/AppText";
import { AppButton } from "../ui/AppButton";
import { colors, spacing } from "../ui/theme";
import { safeLink } from "./links";
import type { RichNode } from "./types";
const inline = new Set([
  "span",
  "strong",
  "em",
  "u",
  "s",
  "mark",
  "br",
  "a",
  "ruby",
  "rt",
]);
export function textContent(nodes: RichNode[]): string {
  return nodes
    .map((n) =>
      n.type === "text"
        ? n.text
        : n.type === "element"
          ? textContent(n.children)
          : "",
    )
    .join("");
}
function Inline({ node, exampleTarget }: { node: RichNode; exampleTarget?: boolean }) {
  // Use the actual bold face for the answer fragments. The plain text
  // between them and the IPA line continue to inherit their normal weight.
  const boldFace = useFontFamily("700");
  if (node.type === "image" || node.type === "audio") return null;
  if (node.type === "text") return <>{node.text}</>;
  if (node.tag === "br") return <>{"\n"}</>;
  const style: TextStyle =
    node.tag === "strong"
      ? { fontWeight: "600" }
      : node.tag === "em"
        ? { fontStyle: "italic" }
        : node.tag === "u"
          ? { textDecorationLine: "underline" }
          : node.tag === "s"
            ? { textDecorationLine: "line-through" }
            : node.tag === "mark"
              ? exampleTarget
                ? { color: colors.transcription, fontWeight: "700", fontFamily: boldFace }
                : { color: colors.learn }
              : node.tag === "rt"
                ? { fontSize: 12, color: colors.review }
                : {};
  const href = node.tag === "a" ? safeLink(node.href) : null;
  return (
    <Text
      accessibilityRole={href ? "link" : undefined}
      onPress={
        href
          ? () => {
              void Linking.openURL(href).catch(() => {});
            }
          : undefined
      }
      style={[
        style,
        href ? { color: colors.accent, textDecorationLine: "underline" } : {},
      ]}
    >
      {node.children.map((n, i) => (
        <Inline key={i} node={n} exampleTarget={exampleTarget} />
      ))}
    </Text>
  );
}
function Disclosure({
  node,
  fontSize,
}: {
  node: Extract<RichNode, { type: "element" }>;
  fontSize: number;
}) {
  const [open, setOpen] = useState(false),
    summary = node.children.find(
      (n) => n.type === "element" && n.tag === "summary",
    );
  return (
    <View style={{ gap: spacing.sm }}>
      <AppButton
        secondary
        label={
          summary?.type === "element" ? textContent(summary.children) : "…"
        }
        onPress={() => setOpen(!open)}
      />
      {open ? (
        <RichContent
          nodes={node.children.filter((n) => n !== summary)}
          fontSize={fontSize}
        />
      ) : null}
    </View>
  );
}
export function RichContent({
  nodes,
  fontSize = 18,
  textStyle,
  exampleTarget,
  ordered = false,
}: {
  nodes: RichNode[];
  fontSize?: number;
  textStyle?: TextStyle;
  exampleTarget?: boolean;
  ordered?: boolean;
}) {
  const language = useContext(CardLanguage),
    japaneseFont = useJapaneseFont();
  const result: ReactNode[] = [],
    group: RichNode[] = [];
  function flush() {
    if (group.length) {
      const copy = [...group];
      group.length = 0;
      // Whitespace between two HTML blocks is not a separate paragraph.
      if (!textContent(copy).trim() && !copy.some(n=>n.type==="element" && n.tag==="br")) return;
      result.push(
        hasRuby(copy) ? (
          <RubyContent key={result.length} nodes={copy} fontSize={fontSize} />
        ) : (
          <AppText
            key={result.length}
            style={{
              fontSize,
              lineHeight: Math.ceil(fontSize * 1.6),
              flexShrink: 1,
              ...(language === "ja" && japaneseFont
                ? { fontFamily: japaneseFont }
                : {}),
              maxWidth: "100%",
              ...textStyle,
            }}
          >
            {copy.map((n, i) => (
              <Inline key={i} node={n} exampleTarget={exampleTarget} />
            ))}
          </AppText>
        ),
      );
    }
  }
  for (const node of nodes) {
    if (node.type === "audio") {
      flush();
      result.push(<PrivateAudio key={result.length} asset={node} />);
      continue;
    }
    if (node.type === "image") {
      flush();
      result.push(<PrivateImage key={result.length} asset={node} />);
      continue;
    }
    if (node.type === "text" || inline.has(node.tag)) {
      group.push(node);
      continue;
    }
    flush();
    const key = result.length;
    if(node.tag==="li"){
      const label=textContent(node.children).trim();
      if(!label && !node.children.length)continue;
      const numbered=/^\d+[.)](?:\s|$)/.test(label);
      // Imported dictionary headings already carry the sense number.
      // Keep an example's bullet next to the first line even when it wraps.
      const marker=numbered || /^[•·]\s/.test(label) ? "" : ordered ? (nodes.slice(0,nodes.indexOf(node)+1).filter(n=>n.type==="element"&&n.tag==="li").length+".") : "•";
      result.push(<View key={key} style={{flexDirection:"row",alignItems:"flex-start",gap:6}}>
        {marker ? <AppText muted style={{fontSize,lineHeight:Math.ceil(fontSize*1.6)}}>{marker}</AppText> : null}
        <View style={{flex:1,minWidth:0}}>
          <RichContent nodes={node.children} fontSize={fontSize} textStyle={textStyle} exampleTarget={exampleTarget}/>
        </View>
      </View>);
    } else if (node.tag === "details")
      result.push(<Disclosure key={key} node={node} fontSize={fontSize} />);
    else
      result.push(
        <View
          key={key}
          style={{
            gap: spacing.sm,
            ...(node.tag === "blockquote"
              ? {
                  borderLeftWidth: 2,
                  borderLeftColor: colors.line,
                  paddingLeft: 12,
                }
              : {}),
          }}
        >
          <RichContent
            ordered={node.tag==="ol"}
            nodes={node.children}
            fontSize={["h3", "h4"].includes(node.tag) ? fontSize + 2 : fontSize}
            textStyle={textStyle}
            exampleTarget={exampleTarget}
          />
        </View>,
      );
  }
  flush();
  return <View style={{ gap: spacing.sm, minWidth: 0 }}>{result}</View>;
}
