import { View, Text, StyleSheet } from "react-native";
import Svg, { Circle } from "react-native-svg";
import { colors } from "../../theme/colors";
import { fonts, numeric } from "../../theme/typography";

interface Totals { calories: number; protein: number; carbs: number; fat: number }

const RADIUS = 52;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
const format = (value: number) => Math.round(value).toLocaleString("fr-FR");

/** Anneau des calories du jour et barres des macronutriments, par rapport aux objectifs. */
export function CalorieRing({ consumed, goals, loading }: { consumed: Totals; goals: Totals; loading?: boolean }) {
  const ratio = goals.calories > 0 ? Math.min(consumed.calories / goals.calories, 1) : 0;
  const macros = [
    { label: "Protéines", value: consumed.protein, goal: goals.protein, color: colors.primary[500] },
    { label: "Glucides", value: consumed.carbs, goal: goals.carbs, color: colors.primary[400] },
    { label: "Lipides", value: consumed.fat, goal: goals.fat, color: colors.primary[300] },
  ];
  return (
    <View style={s.card} accessibilityLabel={`Calories du jour : ${format(consumed.calories)} sur ${format(goals.calories)}`}>
      <View style={s.ring}>
        <Svg width={120} height={120} viewBox="0 0 120 120">
          <Circle cx={60} cy={60} r={RADIUS} fill="none" strokeWidth={12} stroke={colors.primary[100]} />
          {ratio > 0 && (
            <Circle cx={60} cy={60} r={RADIUS} fill="none" strokeWidth={12} strokeLinecap="round" stroke={colors.primary[500]}
              strokeDasharray={`${CIRCUMFERENCE * ratio} ${CIRCUMFERENCE}`} transform="rotate(-90 60 60)" />
          )}
        </Svg>
        <View style={s.center}>
          <Text style={[s.value, numeric]}>{loading ? "…" : format(consumed.calories)}</Text>
          <Text style={s.goal}>/ {format(goals.calories)} kcal</Text>
        </View>
      </View>
      <View style={s.macros}>
        {macros.map((macro) => (
          <View key={macro.label} style={{ gap: 6 }}>
            <View style={s.macroRow}>
              <Text style={s.macroLabel}>{macro.label}</Text>
              <Text style={[s.macroValue, numeric]}>{format(macro.value)} / {format(macro.goal)} g</Text>
            </View>
            <View style={s.track}>
              <View style={[s.fill, { backgroundColor: macro.color, width: `${macro.goal > 0 ? Math.min((macro.value / macro.goal) * 100, 100) : 0}%` }]} />
            </View>
          </View>
        ))}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  card: { flexDirection: "row", alignItems: "center", gap: 20, backgroundColor: colors.white, borderRadius: 24, padding: 20 },
  ring: { width: 120, height: 120 },
  center: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center" },
  value: { fontFamily: fonts.semibold, fontSize: 24, color: colors.ink },
  goal: { fontFamily: fonts.regular, fontSize: 12, color: colors.muted },
  macros: { flex: 1, gap: 12 },
  macroRow: { flexDirection: "row", justifyContent: "space-between" },
  macroLabel: { fontFamily: fonts.regular, fontSize: 13, color: colors.ink },
  macroValue: { fontFamily: fonts.regular, fontSize: 13, color: colors.muted },
  track: { height: 6, borderRadius: 3, backgroundColor: colors.warm[100] },
  fill: { height: 6, borderRadius: 3 },
});
