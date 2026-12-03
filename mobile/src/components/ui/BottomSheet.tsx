import type { ReactNode } from "react";
import { Modal, View, Text, Pressable, ScrollView, StyleSheet, KeyboardAvoidingView, Platform } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { colors } from "../../theme/colors";
import { fonts } from "../../theme/typography";

/** Panneau qui remonte depuis le bas (fiche recette, recherche…) ; fond et bouton pour fermer. */
export function BottomSheet({ open, title, onClose, children }: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={open} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={s.root}>
        <Pressable style={s.backdrop} onPress={onClose} accessibilityLabel="Fermer" accessibilityRole="button" />
        <View style={[s.panel, { paddingBottom: Math.max(insets.bottom, 20) }]} accessibilityViewIsModal>
          <View style={s.handle} />
          <View style={s.header}>
            <Text style={s.title} accessibilityRole="header" numberOfLines={2}>{title}</Text>
            <Pressable onPress={onClose} accessibilityLabel="Fermer" accessibilityRole="button" style={s.close} hitSlop={6}>
              <Ionicons name="close" size={18} color={colors.ink} />
            </Pressable>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.body}>{children}</ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, justifyContent: "flex-end" },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: "rgba(23,32,27,0.45)" },
  panel: { maxHeight: "88%", backgroundColor: colors.white, borderTopLeftRadius: 32, borderTopRightRadius: 32 },
  handle: { alignSelf: "center", width: 40, height: 5, borderRadius: 3, backgroundColor: colors.warm[300], marginTop: 12 },
  header: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 20, paddingTop: 12, paddingBottom: 8 },
  title: { flex: 1, fontFamily: fonts.displaySemibold, fontSize: 20, color: colors.ink },
  close: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.warm[50], alignItems: "center", justifyContent: "center" },
  body: { paddingHorizontal: 20, paddingBottom: 8 },
});
