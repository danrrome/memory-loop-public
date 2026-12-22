import { useCallback, useEffect, useLayoutEffect, useRef, type PropsWithChildren, type ReactNode } from "react";
import {
  Image,
  Keyboard,
  type TextInput,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { AppText } from "./AppText";
import { colors, spacing } from "./theme";
import { SafeAreaView } from "react-native-safe-area-context";
import { ConnectionNotice } from "./ConnectionNotice";
import { keyboardScrollOffset } from "./keyboard-scroll";

export function Screen({
  title,
  description,
  children,
  bottomInset = false,
  scroll = true,
  footer,
  compact = false,
  actions,
  belowHeader,
  scrollResetKey,
  keyboardAware = false,
  keyboardTarget = null,
}: PropsWithChildren<{
  title: string;
  description?: string;
  bottomInset?: boolean;
  scroll?: boolean;
  footer?: ReactNode;
  compact?: boolean;
  actions?: ReactNode;
  belowHeader?: ReactNode;
  scrollResetKey?: string;
  keyboardAware?: boolean;
  keyboardTarget?: TextInput | null;
}>) {
  const scrollRef = useRef<ScrollView>(null), scrollY = useRef(0);
  const targetRef = useRef(keyboardTarget);
  targetRef.current = keyboardTarget;
  const frame = useRef<ReturnType<typeof requestAnimationFrame> | null>(null);
  const measurement = useRef(0);
  // Keep preloaded children mounted when the question changes. A new
  // scroll view would discard their verified images and audio resources.
  useLayoutEffect(() => {
    if (!scrollResetKey) return;
    measurement.current++;
    scrollY.current = 0;
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  }, [scrollResetKey]);
  const revealInput = useCallback(() => {
    if (!keyboardAware || !scroll || Platform.OS === 'web') return;
    const revision = ++measurement.current;
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    // Focus happens before keyboard/layout changes. Measure on the next frame,
    // and again when the keyboard or the resized viewport reports its size.
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      const target = targetRef.current, viewport = scrollRef.current;
      if (!target || !viewport || !target.isFocused()) return;
      viewport.getNativeScrollRef()?.measureInWindow((_x, viewportTop, _width, viewportHeight) => {
        target.measureInWindow((_inputX, inputTop, _inputWidth, inputHeight) => {
          // Native measurements are asynchronous: discard an old card's result.
          if (revision !== measurement.current || targetRef.current !== target || !target.isFocused()) return;
          const y = keyboardScrollOffset({inputTop, inputHeight, viewportTop, viewportHeight,
            keyboardTop: Keyboard.metrics()?.screenY, scrollY: scrollY.current});
          if (Math.abs(y - scrollY.current) > 1) viewport.scrollTo({y, animated: true});
        });
      });
    });
  }, [keyboardAware, scroll]);
  useEffect(() => {
    revealInput();
    if (!keyboardAware) return;
    const subscriptions = (['keyboardDidShow', 'keyboardDidChangeFrame'] as const).map(event =>
      Keyboard.addListener(event, revealInput));
    return () => {
      subscriptions.forEach(subscription => subscription.remove());
      measurement.current++;
      if (frame.current !== null) cancelAnimationFrame(frame.current);
    };
  }, [keyboardTarget, keyboardAware, revealInput]);
  const Container = scroll ? ScrollView : View;
  const brand = (
    <View style={[styles.brand, compact && styles.compactBrand]}>
            <Image
              source={require("../assets/brand.png")}
              style={styles.logo}
              accessibilityIgnoresInvertColors
            />
            {!compact ? <AppText variant="caption" muted>
              Memory Loop
            </AppText> : <AppText style={{flex:1,fontSize:20,fontWeight:'600'}}>{title}</AppText>}
            {actions}
          </View>
  );
  return (
    <SafeAreaView
      edges={
        bottomInset
          ? ["top", "left", "right", "bottom"]
          : ["top", "left", "right"]
      }
      style={styles.page}
    >
      <KeyboardAvoidingView
        style={styles.fill}
        behavior={Platform.OS === "ios" ? "padding" : keyboardAware ? "height" : undefined}
      >
        {compact ? brand : null}
        {belowHeader}
        <Container
          {...(scroll
            ? {
                ...(keyboardAware ? {
                ref: scrollRef,
                style: styles.fill,
                onLayout: revealInput,
                onContentSizeChange: revealInput,
                onScroll: (event: {nativeEvent: {contentOffset: {y: number}}}) => {scrollY.current = event.nativeEvent.contentOffset.y;},
                scrollEventThrottle: 16,
                } : {}),
                contentContainerStyle: [styles.scroll, compact && styles.compact],
                keyboardShouldPersistTaps: "handled" as const,
                keyboardDismissMode:
                  Platform.OS === "ios"
                    ? ("interactive" as const)
                    : ("on-drag" as const),
              }
            : { style: [styles.scroll, styles.fill, compact && styles.compact] })}
        >
          {!compact ? brand : null}
          {!compact ? <AppText variant="title" accessibilityRole="header">
            {title}
          </AppText> : null}
          {description ? <AppText muted>{description}</AppText> : null}
          <ConnectionNotice />
          <View style={[styles.content, !scroll && styles.fill]}>
            {children}
          </View>
        </Container>
        {footer ? <View style={{paddingHorizontal:spacing.lg,paddingVertical:spacing.sm,backgroundColor:colors.page,borderTopWidth:1,borderTopColor:colors.line}}>{footer}</View> : null}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.page },
  fill: { flex: 1 },
  scroll: { flexGrow: 1, padding: spacing.lg, gap: spacing.md },
  brand: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  logo: { width: 36, height: 36, resizeMode: "contain" },
  content: { gap: spacing.md, paddingTop: spacing.sm },
  compact: { padding: 12, gap: 10 },
  compactBrand: { marginHorizontal: 12, paddingTop: 6, minHeight: 58, borderBottomWidth: 1, borderBottomColor: colors.line, paddingBottom: 10 },
});
