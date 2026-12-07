import { View, Text, Pressable, StyleSheet } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { STOCK_ERROR_TEXT, STOCK_ERROR_TITLE, WITHOUT_DEDUCTION_LABEL } from "../../lib/pantry-stock";
import { sheetStyles, TONES } from "../pantry/PantryItemSheet";
import { colors } from "../../theme/colors";
import { fonts } from "../../theme/typography";

/** « Stock impossible à vérifier » : Réessayer, ou choix explicite de continuer sans retrait. */
export function StockCheckAlert({ withoutDeduction, onToggle, onRetry }: {
  withoutDeduction: boolean;
  onToggle: () => void;
  onRetry: () => void;
}) {
  return (
    <View accessibilityRole="alert" style={[s.box, { backgroundColor: TONES.warning.backgroundColor }]}>
      <Text style={[s.text, { color: TONES.warning.color }]}>
        <Text style={{ fontFamily: fonts.semibold }}>{STOCK_ERROR_TITLE}.</Text> {STOCK_ERROR_TEXT}
      </Text>
      <View style={s.actions}>
        <Pressable onPress={onRetry} accessibilityRole="button" style={s.retry}>
          <Text style={s.primaryText}>Réessayer</Text>
        </Pressable>
        <Pressable onPress={onToggle} accessibilityRole="checkbox" accessibilityState={{ checked: withoutDeduction }} aria-checked={withoutDeduction} style={s.check}>
          <View style={[s.tick, withoutDeduction && s.tickOn]}>
            {withoutDeduction && <Ionicons name="checkmark" size={15} color={colors.white} />}
          </View>
          <Text style={s.checkText}>{WITHOUT_DEDUCTION_LABEL}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  primaryText: sheetStyles.primaryText,
  box: { borderRadius: 16, paddingHorizontal: 14, paddingVertical: 12, gap: 8 },
  text: { fontFamily: fonts.regular, fontSize: 14, lineHeight: 20 },
  actions: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 12, rowGap: 4 },
  retry: { height: 40, borderRadius: 999, backgroundColor: colors.primary[500], paddingHorizontal: 16, justifyContent: "center" },
  check: { minHeight: 44, flexShrink: 1, flexDirection: "row", alignItems: "center", gap: 8 },
  tick: { width: 22, height: 22, borderRadius: 7, borderWidth: 1.5, borderColor: colors.warm[500], backgroundColor: colors.white, alignItems: "center", justifyContent: "center" },
  tickOn: { backgroundColor: colors.primary[500], borderColor: colors.primary[500] },
  checkText: { flexShrink: 1, fontFamily: fonts.regular, fontSize: 14, color: colors.ink },
});
