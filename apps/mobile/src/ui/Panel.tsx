import { StyleSheet, View, type ViewProps } from 'react-native';
import { colors, radius, spacing } from './theme';
export function Panel({ style, ...props }: ViewProps) {
  return <View {...props} style={[styles.panel, style]} />;
}
const styles = StyleSheet.create({
  panel: { backgroundColor: colors.surface, borderColor: colors.line, borderWidth: 1,
    borderRadius: radius.panel, padding: spacing.lg, gap: spacing.md },
});
