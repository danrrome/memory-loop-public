import { CardLanguage } from "./LanguageContext";
import { useJapaneseFont } from "../ui/AppFonts";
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
function Inline({ node }: { node: RichNode }) {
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
              ? { color: colors.learn }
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
        <Inline key={i} node={n} />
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
}: {
  nodes: RichNode[];
  fontSize?: number;
  textStyle?: TextStyle;
}) {
  const language = useContext(CardLanguage),
    japaneseFont = useJapaneseFont();
  const result: ReactNode[] = [],
    group: RichNode[] = [];
  function flush() {
    if (group.length) {
      const copy = [...group];
      group.length = 0;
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
              <Inline key={i} node={n} />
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
    if (node.tag === "details")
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
          {node.tag === "li" ? <AppText muted>•</AppText> : null}
          <RichContent
            nodes={node.children}
            fontSize={["h3", "h4"].includes(node.tag) ? fontSize + 2 : fontSize}
            textStyle={textStyle}
          />
        </View>,
      );
  }
  flush();
  return <View style={{ gap: spacing.sm, minWidth: 0 }}>{result}</View>;
}
