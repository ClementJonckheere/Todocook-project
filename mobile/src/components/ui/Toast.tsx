import { useEffect } from "react";
import { View, Text, Pressable, StyleSheet } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { colors } from "../../theme/colors";
import { fonts } from "../../theme/typography";

export interface ToastAction {
  label: string;
  onPress: () => void;
}

/** Confirmation flottante au-dessus de la barre d'onglets (« 1 portion enregistrée · Modifier · Annuler »). */
export function Toast({ message, detail, actions = [], onDismiss, duration = 6000 }: {
  message: string | null;
  detail?: string;
  actions?: ToastAction[];
  onDismiss: () => void;
  duration?: number;
}) {
  const insets = useSafeAreaInsets();
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(onDismiss, duration);
    return () => clearTimeout(timer);
  }, [message, duration, onDismiss]);

  if (!message) return null;
  return (
    <View pointerEvents="box-none" style={[s.wrapper, { bottom: Math.max(insets.bottom, 12) + 76 }]}>
      <View style={s.toast} accessibilityLiveRegion="polite" accessibilityRole="alert">
        <View style={{ flex: 1, paddingVertical: 4 }}>
          <Text style={s.message}>{message}</Text>
          {detail ? <Text style={s.detail} numberOfLines={2}>{detail}</Text> : null}
        </View>
        {actions.map((action) => (
          <Pressable key={action.label} onPress={() => { action.onPress(); onDismiss(); }} accessibilityRole="button" style={s.action} hitSlop={4}>
            <Text style={s.actionText}>{action.label}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  wrapper: { position: "absolute", left: 16, right: 16 },
  toast: {
    flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: colors.ink, borderRadius: 18, paddingVertical: 8, paddingLeft: 18, paddingRight: 8,
    shadowColor: colors.ink, shadowOpacity: 0.22, shadowRadius: 16, shadowOffset: { width: 0, height: 12 }, elevation: 12,
    borderWidth: 1, borderColor: "rgba(255,255,255,0.15)",
  },
  message: { fontFamily: fonts.medium, fontSize: 14, color: colors.white },
  detail: { fontFamily: fonts.regular, fontSize: 12, color: colors.warm[500], marginTop: 2 },
  action: { height: 40, paddingHorizontal: 12, justifyContent: "center" },
  actionText: { fontFamily: fonts.semibold, fontSize: 14, color: colors.primary[200] },
});
