import { useEffect, useState } from "react";
import { View, Text, TextInput, Pressable, ScrollView, StyleSheet } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { addDays, format, parseISO } from "date-fns";
import { fr } from "date-fns/locale";
import { apiRequest, apiUrl } from "../../lib/api";
import { capitalize } from "../../lib/units";
import { BottomSheet } from "../ui/BottomSheet";
import { colors } from "../../theme/colors";
import { fonts } from "../../theme/typography";

interface Recipe { id: number; name: string; calories: number; servings: number; is_favorite?: boolean }

const MEALS = [
  { value: "petit-dejeuner", label: "Petit-déj." },
  { value: "dejeuner", label: "Déjeuner" },
  { value: "diner", label: "Dîner" },
  { value: "collation", label: "Collation" },
];

function Chip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: on }} style={[s.chip, on && s.chipOn]}>
      <Text style={[s.chipText, on && s.chipTextOn]}>{label}</Text>
    </Pressable>
  );
}

/** Recherche d'une recette puis ajout au planning (jour et repas) dans le même panneau. */
export function RecipeSearchSheet({ open, today, days: dayOptions, initialDay, onClose, onPlanned }: {
  open: boolean;
  today: string;
  days?: string[];
  initialDay?: string;
  onClose: () => void;
  onPlanned: (message: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<{ query: string; recipes: Recipe[] }>({ query: "", recipes: [] });
  const [selected, setSelected] = useState<Recipe | null>(null);
  const [day, setDay] = useState(today);
  const [meal, setMeal] = useState("diner");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const term = query.trim();
  useEffect(() => {
    if (term.length < 2) return;
    const timer = setTimeout(async () => {
      try {
        const res = await apiRequest(apiUrl(`/api/recipes?search=${encodeURIComponent(term)}`));
        const data = await res.json();
        setResults({ query: term, recipes: Array.isArray(data) ? data : [] });
      } catch {
        setResults({ query: term, recipes: [] });
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [term]);
  const recipes = term.length >= 2 && results.query === term ? results.recipes : [];
  const searched = term.length >= 2 && results.query === term;
  const days = dayOptions ?? Array.from({ length: 7 }, (_, i) => format(addDays(parseISO(today), i), "yyyy-MM-dd"));
  const startDay = initialDay && days.includes(initialDay) ? initialDay : days[0];

  const close = () => { setSelected(null); setError(""); onClose(); };

  const plan = async () => {
    if (!selected) return;
    setBusy(true);
    setError("");
    try {
      const res = await apiRequest(apiUrl("/api/meal-plans"), { method: "POST", body: JSON.stringify({ recipe_id: selected.id, date: day, meal_type: meal }) });
      if (!res.ok) throw new Error();
      const when = day === today ? "aujourd'hui" : format(parseISO(day), "EEEE d MMMM", { locale: fr });
      onPlanned(`« ${selected.name} » prévu ${when}.`);
      setQuery("");
      close();
    } catch {
      setError("La recette n'a pas pu être ajoutée au planning. Réessayez.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <BottomSheet open={open} title={selected ? "Ajouter au planning" : "Rechercher une recette"} onClose={close}>
      {!selected ? (
        <View style={{ gap: 12, paddingBottom: 8 }}>
          <View style={s.search}>
            <Ionicons name="search" size={18} color={colors.muted} />
            <TextInput autoFocus value={query} onChangeText={setQuery} placeholder="Une recette, un ingrédient…" placeholderTextColor={colors.muted}
              style={s.searchInput} accessibilityLabel="Nom d'une recette ou d'un ingrédient" returnKeyType="search" />
          </View>
          {searched && recipes.length === 0 && <Text style={s.muted}>Aucune recette trouvée.</Text>}
          {recipes.map((recipe, index) => (
            <Pressable key={recipe.id} onPress={() => { setSelected(recipe); setDay(startDay); }} style={[s.result, index > 0 && s.border]} accessibilityRole="button">
              <Text style={s.resultName}>{recipe.name}</Text>
              <Text style={s.muted}>{Math.round(recipe.calories / Math.max(recipe.servings || 1, 1))} kcal / portion</Text>
            </Pressable>
          ))}
        </View>
      ) : (
        <View style={{ gap: 16, paddingBottom: 8 }}>
          <Text style={s.resultName}>{selected.name}</Text>
          <View style={{ gap: 8 }}>
            <Text style={s.label}>Jour</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
              {days.map((value) => (
                <Chip key={value} on={value === day} onPress={() => setDay(value)}
                  label={value === today ? "Aujourd'hui" : capitalize(format(parseISO(value), "EEE d", { locale: fr }).replace(".", ""))} />
              ))}
            </ScrollView>
          </View>
          <View style={{ gap: 8 }}>
            <Text style={s.label}>Repas</Text>
            <View style={s.wrap}>{MEALS.map((option) => <Chip key={option.value} label={option.label} on={option.value === meal} onPress={() => setMeal(option.value)} />)}</View>
          </View>
          {error ? <Text style={s.error}>{error}</Text> : null}
          <View style={{ flexDirection: "row", gap: 10 }}>
            <Pressable onPress={plan} disabled={busy} style={[s.primary, busy && { opacity: 0.6 }]} accessibilityRole="button">
              <Text style={s.primaryText}>Ajouter au planning</Text>
            </Pressable>
            <Pressable onPress={() => setSelected(null)} style={s.back} accessibilityRole="button"><Text style={s.backText}>Retour</Text></Pressable>
          </View>
        </View>
      )}
    </BottomSheet>
  );
}

const s = StyleSheet.create({
  search: { flexDirection: "row", alignItems: "center", gap: 10, height: 48, borderRadius: 999, backgroundColor: colors.warm[50], paddingHorizontal: 16 },
  searchInput: { flex: 1, fontFamily: fonts.regular, fontSize: 16, color: colors.ink },
  muted: { fontFamily: fonts.regular, fontSize: 13, color: colors.muted },
  result: { minHeight: 56, justifyContent: "center", gap: 2 },
  border: { borderTopWidth: 1, borderTopColor: colors.warm[100] },
  resultName: { fontFamily: fonts.semibold, fontSize: 15, color: colors.ink },
  label: { fontFamily: fonts.semibold, fontSize: 14, color: colors.ink },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { height: 40, borderRadius: 999, paddingHorizontal: 16, justifyContent: "center", borderWidth: 1.5, borderColor: colors.warm[300], backgroundColor: colors.white },
  chipOn: { backgroundColor: colors.primary[100], borderColor: colors.primary[500] },
  chipText: { fontFamily: fonts.semibold, fontSize: 14, color: colors.ink },
  chipTextOn: { color: colors.primary[700] },
  error: { fontFamily: fonts.medium, fontSize: 13, color: colors.accent[700] },
  primary: { flex: 1, height: 48, borderRadius: 999, backgroundColor: colors.primary[500], alignItems: "center", justifyContent: "center" },
  primaryText: { fontFamily: fonts.semibold, fontSize: 15, color: colors.white },
  back: { height: 48, paddingHorizontal: 16, justifyContent: "center" },
  backText: { fontFamily: fonts.semibold, fontSize: 15, color: colors.ink },
});
