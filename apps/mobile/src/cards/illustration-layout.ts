// Keep squares at 80% of the available width. A wider picture needs a
// shorter frame, otherwise "contain" leaves empty bands above and below it.
export const illustrationFrame = {
  width: "100%", aspectRatio: 5 / 4, maxHeight: 384, borderRadius: 12,
} as const;

// Android sends decoded dimensions in source. React Native Web forwards
// the browser load event, whose target holds the intrinsic image size.
export function illustrationRatio(event: {
  nativeEvent: { source?: { width: number; height: number }; target?: unknown };
}) {
  const source = event.nativeEvent.source;
  const target = event.nativeEvent.target as { naturalWidth?: number; naturalHeight?: number } | null;
  const width = source?.width ?? target?.naturalWidth ?? 0;
  const height = source?.height ?? target?.naturalHeight ?? 0;
  const ratio = height > 0 ? width / height : 0;
  return Number.isFinite(ratio) ? Math.max(illustrationFrame.aspectRatio, ratio) : illustrationFrame.aspectRatio;
}
