import { useCallback, useEffect, useState } from "react";
import { View, Text, TextInput, Pressable, ScrollView, StyleSheet, RefreshControl } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { addDays, format, parseISO } from "date-fns";
import { fr } from "date-fns/locale";
import { apiRequest, apiUrl } from "../../src/lib/api";
import { MEAL_LABELS, type MealType } from "../../src/lib/food-journal";
import { useToday } from "../../src/lib/use-today";
import { capitalize } from "../../src/lib/units";
import { AddFoodSheet, type JournalFood } from "../../src/components/journal/AddFoodSheet";
import { JournalEntrySheet, type JournalEntry } from "../../src/components/journal/JournalEntrySheet";
import { RepeatMealSheet } from "../../src/components/journal/RepeatMealSheet";
import { mealForHour } from "../../src/components/scanner/ScanJournalForm";
import { lastMealSummary, repeatTitle, type LastMeal } from "../../src/lib/repeat-meal";
import { Toast } from "../../src/components/ui/Toast";
import { colors } from "../../src/theme/colors";
import { fonts, numeric } from "../../src/theme/typography";
import { TAB_BAR_SPACE } from "../../src/theme/layout";

interface ConsumedMeal {
  id: number;
  recipe_name: string;
  meal_type: MealType;
  consumed_portions: number;
  calories: number; // par portion, figées au moment du repas
}

interface DayData {
  day: string;
  entries: JournalEntry[];
  meals: ConsumedMeal[];
  /** null : totaux non chargés (erreur serveur ou réseau). */
  totals: { calories: number; protein: number; carbs: number; fat: number } | null;
  /** Les repas du jour n'ont pas pu être chargés : ne jamais afficher « Rien de noté » à la place. */
  failed: boolean;
}

const MEAL_ORDER: MealType[] = ["petit-dejeuner", "dejeuner", "collation", "diner"];
const json = (res: Response) => (res.ok ? res.json() : null);
/** Liste attendue : une réponse en erreur ou mal formée est un échec, pas une liste vide. */
const list = async (res: Response) => {
  const data = res.ok ? await res.json() : null;
  if (!Array.isArray(data)) throw new Error("Chargement impossible");
  return data;
};
const kcal = (value: number) => Math.round(value).toLocaleString("fr-FR");
const iso = (date: Date) => format(date, "yyyy-MM-dd");
const isDay = (value?: string) => !!value && /^\d{4}-\d{2}-\d{2}$/.test(value);

export default function JournalAlimentaireScreen() {
  const router = useRouter();
  const today = useToday();
  // Jour transmis par le planning ou le scanner (?date=AAAA-MM-JJ), puis choisi avec les flèches
  const params = useLocalSearchParams<{ date?: string }>();
  const [picked, setPicked] = useState<{ param?: string; day: string } | null>(null);
  const wanted = picked && picked.param === params.date ? picked.day : isDay(params.date) ? params.date! : today;
  // Jamais un jour futur : le journal note ce qui a été mangé
  const day = wanted <= today ? wanted : today;
  const pickDay = (next: string) => {
    Haptics.selectionAsync().catch(() => undefined);
    setPicked({ param: params.date, day: next });
  };

  const [data, setData] = useState<DayData | null>(null);
  const [goal, setGoal] = useState<number | null>(null);
  const [recent, setRecent] = useState<JournalFood[]>([]);
  const [revision, setRevision] = useState(0);
  const reload = useCallback(() => setRevision((n) => n + 1), []);
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState("");
  // failed : la recherche a échoué (panne, coupure) : ce n'est pas « aucun aliment trouvé »
  const [results, setResults] = useState<{ term: string; items: JournalFood[]; failed: boolean }>({ term: "", items: [], failed: false });
  const [searchAttempt, setSearchAttempt] = useState(0);
  const [adding, setAdding] = useState<JournalFood | null>(null);
  const [editing, setEditing] = useState<JournalEntry | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const dismissToast = useCallback(() => setToast(null), []);
  // « Reprendre mon dernier repas » : repas suggéré selon l'heure, dernier repas de ce type avant le jour affiché
  const suggestedMeal = mealForHour(new Date().getHours());
  const [lastMeal, setLastMeal] = useState<LastMeal | null>(null);
  const [repeating, setRepeating] = useState<LastMeal | null>(null);

  useEffect(() => {
    let active = true;
    Promise.allSettled([
      apiRequest(apiUrl(`/api/food-journal?date=${day}`)).then(list),
      apiRequest(apiUrl(`/api/meal-plans?startDate=${day}&endDate=${day}`)).then(list),
      apiRequest(apiUrl(`/api/daily-logs?date=${day}`)).then(list),
    ])
      .then(([entries, meals, logs]) => {
        if (!active) return;
        const log = logs.status === "fulfilled" ? logs.value[0] : undefined;
        setData({
          day,
          entries: entries.status === "fulfilled" ? entries.value : [],
          meals: meals.status === "fulfilled" ? meals.value.filter((meal: ConsumedMeal) => meal.consumed_portions > 0) : [],
          totals: logs.status === "fulfilled" ? {
            calories: Number(log?.calories ?? 0),
            protein: Number(log?.protein ?? 0),
            carbs: Number(log?.carbs ?? 0),
            fat: Number(log?.fat ?? 0),
          } : null,
          failed: entries.status === "rejected" || meals.status === "rejected",
        });
      })
      .finally(() => { if (active) setRefreshing(false); });
    return () => { active = false; };
  }, [day, revision]);

  useEffect(() => {
    let active = true;
    apiRequest(apiUrl("/api/users")).then(json).then((user) => { if (active) setGoal(user?.daily_calorie_goal ?? null); }).catch(() => undefined);
    apiRequest(apiUrl("/api/food-journal/recent")).then(json).then((foods) => { if (active && Array.isArray(foods)) setRecent(foods); }).catch(() => undefined);
    return () => { active = false; };
  }, [revision]);

  useEffect(() => {
    let active = true;
    apiRequest(apiUrl(`/api/food-journal/repeat?meal_type=${suggestedMeal}&before=${day}`))
      .then((res) => (res.ok ? res.json() : null))
      .then((found: LastMeal | null) => { if (active) setLastMeal(found && Array.isArray(found.items) && found.items.length ? found : null); })
      .catch(() => { if (active) setLastMeal(null); });
    return () => { active = false; };
  }, [suggestedMeal, day, revision]);

  // Recharge en revenant sur l'onglet (produit scanné, repas mangé dans le planning…)
  useFocusEffect(reload);

  const term = search.trim();
  useEffect(() => {
    if (term.length < 2) return;
    let active = true;
    const timer = setTimeout(() => {
      apiRequest(apiUrl(`/api/ingredients?search=${encodeURIComponent(term)}`))
        .then(async (res) => {
          const items = await res.json().catch(() => null);
          if (!res.ok || !Array.isArray(items)) throw new Error("Catalogue indisponible");
          if (active) setResults({ term, items, failed: false });
        })
        .catch(() => { if (active) setResults({ term, items: [], failed: true }); });
    }, 200);
    return () => { active = false; clearTimeout(timer); };
  }, [term, searchAttempt]);
  const searched = term.length >= 2 && results.term === term;
  const searchFailed = searched && results.failed;
  const matches = searched ? results.items : [];
  const retrySearch = () => {
    setResults({ term: "", items: [], failed: false });
    setSearchAttempt((n) => n + 1);
  };
  const retryDay = () => { setRefreshing(true); reload(); };

  const changed = (message: string, removedId?: number) => {
    setToast(message);
    // Suppression visible tout de suite, avant le rechargement
    if (removedId) setData((current) => current && { ...current, entries: current.entries.filter((entry) => entry.id !== removedId) });
    reload();
  };
  const choose = (food: JournalFood) => { setAdding(food); setSearch(""); };

  const current = data?.day === day ? data : null;
  const totals = current?.totals ?? null;
  const consumed = totals?.calories ?? 0;
  const remaining = goal ? goal - consumed : null;
  const yesterday = iso(addDays(parseISO(today), -1));
  const dayTitle = day === today ? "Aujourd’hui" : day === yesterday ? "Hier" : capitalize(format(parseISO(day), "EEEE d", { locale: fr }));
  // Proposé tant que ce repas n'est pas encore noté pour le jour affiché
  const showRepeat = !!current && !current.failed && !!lastMeal && lastMeal.meal_type === suggestedMeal
    && !current.entries.some((entry) => entry.meal_type === lastMeal.meal_type)
    && !current.meals.some((meal) => meal.meal_type === lastMeal.meal_type);
  const sections = MEAL_ORDER.map((meal) => {
    const meals = (current?.meals ?? []).filter((item) => item.meal_type === meal);
    const entries = (current?.entries ?? []).filter((item) => item.meal_type === meal);
    const total = meals.reduce((sum, item) => sum + item.calories * item.consumed_portions, 0)
      + entries.reduce((sum, item) => sum + (item.calories_100g * item.grams) / 100, 0);
    return { meal, meals, entries, total };
  }).filter((section) => section.meals.length + section.entries.length > 0);

  return (
    <SafeAreaView style={s.container} edges={["top"]}>
      <ScrollView
        contentContainerStyle={s.content}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); reload(); }} tintColor={colors.primary[500]} />}
      >
        <View style={s.header}>
          <Pressable onPress={() => pickDay(iso(addDays(parseISO(day), -1)))} accessibilityLabel="Jour précédent" accessibilityRole="button" style={s.round}>
            <Ionicons name="chevron-back" size={18} color={colors.ink} />
          </Pressable>
          <View style={{ flex: 1, alignItems: "center", gap: 2 }}>
            <Text style={s.title} accessibilityRole="header" numberOfLines={1}>{dayTitle}</Text>
            {day === today ? (
              <Text style={s.subtitle}>{capitalize(format(parseISO(day), "EEEE d MMMM", { locale: fr }))}</Text>
            ) : (
              <Pressable onPress={() => pickDay(today)} accessibilityRole="button" hitSlop={8}>
                <Text style={[s.subtitle, s.backToday]}>{capitalize(format(parseISO(day), "d MMMM", { locale: fr }))} · Revenir à aujourd’hui</Text>
              </Pressable>
            )}
          </View>
          <Pressable
            onPress={() => pickDay(iso(addDays(parseISO(day), 1)))}
            disabled={day >= today}
            accessibilityLabel="Jour suivant"
            accessibilityRole="button"
            accessibilityState={{ disabled: day >= today }}
            style={[s.round, day >= today && { opacity: 0.4 }]}
          >
            <Ionicons name="chevron-forward" size={18} color={colors.ink} />
          </Pressable>
        </View>

        {/* Seul le total manque : les repas restent affichés en dessous */}
        {current && !totals && !current.failed ? (
          <View style={[s.total, { alignItems: "center", gap: 4 }]} accessibilityRole="alert">
            <Text style={s.emptyTitle}>Total indisponible.</Text>
            <Text style={[s.subtitle, { textAlign: "center" }]}>Vos repas sont bien enregistrés : le total n’a pas pu être chargé.</Text>
            <Pressable onPress={retryDay} disabled={refreshing} accessibilityRole="button" style={[s.retry, refreshing && { opacity: 0.6 }]}>
              <Text style={s.retryText}>{refreshing ? "Chargement…" : "Réessayer"}</Text>
            </Pressable>
          </View>
        ) : (
          <View style={s.total} accessibilityLabel={totals ? `Total du jour : ${kcal(consumed)} kilocalories` : "Total du jour indisponible"}>
            <View style={s.totalRow}>
              <Text style={s.totalValue}>{totals ? kcal(consumed) : current ? "—" : "…"} <Text style={s.totalUnit}>kcal</Text></Text>
              {remaining !== null && totals && (
                <Text style={s.subtitle}>{remaining >= 0 ? `Reste ${kcal(remaining)} kcal` : `${kcal(-remaining)} kcal au-dessus de l’objectif`}</Text>
              )}
            </View>
            <View style={s.bar}>
              <View style={[s.barFill, {
                width: `${goal ? Math.min((consumed / goal) * 100, 100) : 0}%`,
                backgroundColor: remaining !== null && remaining < 0 ? colors.accent[500] : colors.primary[500],
              }]} />
            </View>
            {totals && (
              <Text style={s.macros}>
                Protéines {kcal(totals.protein)} g · Glucides {kcal(totals.carbs)} g · Lipides {kcal(totals.fat)} g
              </Text>
            )}
          </View>
        )}

        <View style={{ gap: 8 }}>
          <View style={s.search}>
            <Ionicons name="search" size={18} color={colors.muted} />
            <TextInput
              accessibilityLabel="Ajouter un aliment au journal"
              value={search}
              onChangeText={setSearch}
              placeholder="Ajouter un aliment"
              placeholderTextColor={colors.muted}
              style={s.searchInput}
              returnKeyType="search"
            />
            {search ? (
              <Pressable onPress={() => setSearch("")} accessibilityLabel="Effacer la recherche" accessibilityRole="button" style={s.searchIcon}>
                <Ionicons name="close" size={18} color={colors.muted} />
              </Pressable>
            ) : null}
            <Pressable
              onPress={() => router.push({ pathname: "/scanner", params: { from: "journal", date: day } })}
              accessibilityLabel="Scanner un produit"
              accessibilityRole="button"
              style={[s.searchIcon, { backgroundColor: colors.primary[100] }]}
            >
              <Ionicons name="barcode-outline" size={18} color={colors.primary[700]} />
            </Pressable>
          </View>
          {term.length >= 2 && (
            <View style={s.results}>
              {searchFailed ? (
                <View accessibilityRole="alert" style={s.searchError}>
                  <Text style={[s.subtitle, { flex: 1 }]}>
                    <Text style={s.errorTitle}>Catalogue indisponible.</Text> La recherche n’a pas abouti : vérifiez la connexion, ou utilisez le scanner.
                  </Text>
                  <Pressable onPress={retrySearch} accessibilityRole="button" style={s.retrySmall}>
                    <Text style={s.retrySmallText}>Réessayer</Text>
                  </Pressable>
                </View>
              ) : searched && matches.length === 0 ? (
                <Text accessibilityLiveRegion="polite" style={[s.subtitle, { padding: 16 }]}>Aucun aliment trouvé. Essayez le scanner.</Text>
              ) : (
                matches.map((food, index) => (
                  <Pressable key={food.id} onPress={() => choose(food)} accessibilityRole="button" style={({ pressed }) => [s.result, index > 0 && s.rowBorder, pressed && { backgroundColor: colors.warm[50] }]}>
                    <Text style={s.rowName}>{food.name}</Text>
                    <Text style={s.rowMeta}>
                      {[food.brand, food.calories !== null ? `${Math.round(food.calories)} kcal / 100 ${food.package_unit === "ml" ? "ml" : "g"}` : "valeurs inconnues"].filter(Boolean).join(" · ")}
                    </Text>
                  </Pressable>
                ))
              )}
            </View>
          )}
        </View>

        {recent.length > 0 && term.length < 2 && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={s.recentScroll} contentContainerStyle={s.recent} keyboardShouldPersistTaps="handled">
            <Text style={s.subtitle}>Récents</Text>
            {recent.map((food) => (
              <Pressable key={food.id} onPress={() => choose(food)} accessibilityRole="button" style={({ pressed }) => [s.recentChip, pressed && { transform: [{ scale: 0.96 }] }]}>
                <Text style={s.recentText}>{food.name}</Text>
              </Pressable>
            ))}
          </ScrollView>
        )}

        {showRepeat && lastMeal && term.length < 2 ? (
          <Pressable onPress={() => setRepeating(lastMeal)} accessibilityRole="button" style={({ pressed }) => [s.repeat, pressed && { transform: [{ scale: 0.99 }] }]}>
            <View style={s.repeatIcon}><Ionicons name="time-outline" size={18} color={colors.primary[700]} /></View>
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Text style={s.rowName}>{repeatTitle(lastMeal.meal_type)}</Text>
              <Text numberOfLines={1} style={s.subtitle}>{lastMealSummary(lastMeal.items)}</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={colors.muted} />
          </Pressable>
        ) : null}

        {!current ? (
          <View style={{ gap: 8 }} accessibilityLabel="Chargement">
            {[0, 1].map((i) => <View key={i} style={s.skeleton} />)}
          </View>
        ) : current.failed ? (
          <View style={s.empty} accessibilityRole="alert">
            <Ionicons name="cloud-offline-outline" size={26} color={colors.muted} />
            <Text style={s.emptyTitle}>Impossible de charger les repas.</Text>
            <Text style={[s.subtitle, { textAlign: "center" }]}>Vos saisies ne sont pas perdues : vérifiez la connexion puis réessayez.</Text>
            <Pressable onPress={retryDay} disabled={refreshing} accessibilityRole="button" style={[s.retry, refreshing && { opacity: 0.6 }]}>
              <Text style={s.retryText}>{refreshing ? "Chargement…" : "Réessayer"}</Text>
            </Pressable>
          </View>
        ) : sections.length === 0 ? (
          <View style={s.empty}>
            <Text style={s.emptyTitle}>Rien de noté pour ce jour.</Text>
            <Text style={[s.subtitle, { textAlign: "center" }]}>Ajoutez un aliment ci-dessus, ou marquez un repas planifié comme mangé.</Text>
          </View>
        ) : (
          sections.map((section) => (
            <View key={section.meal} style={{ gap: 8 }}>
              <View style={s.sectionHeader}>
                <Text style={s.sectionTitle} accessibilityRole="header">{MEAL_LABELS[section.meal]}</Text>
                <Text style={[s.sectionTitle, numeric]}>{kcal(section.total)} kcal</Text>
              </View>
              <View style={s.list}>
                {section.meals.map((meal, index) => (
                  <Pressable
                    key={`plan-${meal.id}`}
                    onPress={() => router.navigate({ pathname: "/calendrier", params: { jour: day, repas: String(meal.id) } })}
                    accessibilityRole="link"
                    style={({ pressed }) => [s.row, index > 0 && s.rowBorder, pressed && { backgroundColor: colors.warm[50] }]}
                  >
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={s.rowName} numberOfLines={1}>{meal.recipe_name}</Text>
                      <Text style={s.rowMeta}>Repas planifié · {meal.consumed_portions.toLocaleString("fr-FR")} portion{meal.consumed_portions > 1 ? "s" : ""}</Text>
                    </View>
                    <Text style={s.rowKcal}>{kcal(meal.calories * meal.consumed_portions)}</Text>
                  </Pressable>
                ))}
                {section.entries.map((entry, index) => (
                  <Pressable
                    key={entry.id}
                    onPress={() => setEditing(entry)}
                    accessibilityRole="button"
                    accessibilityLabel={`${entry.name}, ${entry.grams.toLocaleString("fr-FR")} ${entry.unit ?? "g"}, ${kcal((entry.calories_100g * entry.grams) / 100)} kcal`}
                    style={({ pressed }) => [s.row, (index > 0 || section.meals.length > 0) && s.rowBorder, pressed && { backgroundColor: colors.warm[50] }]}
                  >
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={s.rowName} numberOfLines={1}>{entry.name}</Text>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                        <Text style={s.rowMeta}>{entry.grams.toLocaleString("fr-FR")} {entry.unit ?? "g"}</Text>
                        {entry.from_pantry && <Text style={s.badge}>Garde-manger</Text>}
                      </View>
                    </View>
                    <Text style={s.rowKcal}>{kcal((entry.calories_100g * entry.grams) / 100)}</Text>
                  </Pressable>
                ))}
              </View>
            </View>
          ))
        )}
      </ScrollView>

      <RepeatMealSheet meal={repeating} day={day} onClose={() => setRepeating(null)} onAdded={(message) => changed(message)} />
      <AddFoodSheet food={adding} day={day} onClose={() => setAdding(null)} onAdded={(message) => changed(message)} />
      <JournalEntrySheet entry={editing} onClose={() => setEditing(null)} onChanged={changed} />
      <Toast message={toast} onDismiss={dismissToast} />
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.warm[50] },
  content: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: TAB_BAR_SPACE, gap: 18 },
  header: { flexDirection: "row", alignItems: "center", gap: 12 },
  round: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.white, alignItems: "center", justifyContent: "center" },
  title: { fontFamily: fonts.display, fontSize: 26, color: colors.ink, letterSpacing: -0.4 },
  subtitle: { fontFamily: fonts.regular, fontSize: 13, color: colors.muted, lineHeight: 19 },
  backToday: { fontFamily: fonts.semibold, color: colors.primary[700] },
  total: { backgroundColor: colors.white, borderRadius: 24, paddingHorizontal: 18, paddingVertical: 16, gap: 10 },
  totalRow: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: 12 },
  totalValue: { fontFamily: fonts.semibold, fontSize: 26, color: colors.ink, ...numeric },
  totalUnit: { fontFamily: fonts.medium, fontSize: 14, color: colors.muted },
  bar: { height: 8, borderRadius: 4, backgroundColor: colors.warm[100], overflow: "hidden" },
  barFill: { height: 8, borderRadius: 4 },
  macros: { fontFamily: fonts.regular, fontSize: 12, color: colors.muted, ...numeric },
  search: { height: 52, borderRadius: 999, backgroundColor: colors.white, borderWidth: 1.5, borderColor: colors.warm[300], flexDirection: "row", alignItems: "center", gap: 8, paddingLeft: 16, paddingRight: 6 },
  searchInput: { flex: 1, fontFamily: fonts.regular, fontSize: 16, color: colors.ink, paddingVertical: 0, outlineWidth: 0 },
  searchIcon: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  results: { backgroundColor: colors.white, borderRadius: 20, overflow: "hidden", shadowColor: colors.ink, shadowOpacity: 0.1, shadowRadius: 12, shadowOffset: { width: 0, height: 6 }, elevation: 4 },
  result: { minHeight: 52, justifyContent: "center", paddingHorizontal: 16, paddingVertical: 8, gap: 2 },
  recentScroll: { marginHorizontal: -20, marginTop: -6 },
  recent: { paddingHorizontal: 20, gap: 8, alignItems: "center" },
  recentChip: { height: 36, borderRadius: 999, backgroundColor: colors.white, paddingHorizontal: 14, justifyContent: "center" },
  recentText: { fontFamily: fonts.medium, fontSize: 13, color: colors.ink },
  repeat: { backgroundColor: colors.white, borderRadius: 24, paddingHorizontal: 16, paddingVertical: 14, flexDirection: "row", alignItems: "center", gap: 12 },
  repeatIcon: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.primary[100], alignItems: "center", justifyContent: "center" },
  skeleton: { height: 96, borderRadius: 20, backgroundColor: colors.white, opacity: 0.7 },
  empty: { backgroundColor: colors.white, borderRadius: 24, padding: 24, alignItems: "center", gap: 4 },
  retry: { marginTop: 10, height: 44, borderRadius: 999, backgroundColor: colors.primary[500], paddingHorizontal: 22, justifyContent: "center" },
  retryText: { fontFamily: fonts.semibold, fontSize: 15, color: colors.white },
  searchError: { flexDirection: "row", alignItems: "center", gap: 12, padding: 16 },
  errorTitle: { fontFamily: fonts.semibold, color: colors.ink },
  retrySmall: { height: 36, borderRadius: 999, borderWidth: 1.5, borderColor: colors.warm[300], backgroundColor: colors.white, paddingHorizontal: 14, justifyContent: "center" },
  retrySmallText: { fontFamily: fonts.semibold, fontSize: 14, color: colors.ink },
  emptyTitle: { fontFamily: fonts.semibold, fontSize: 15, color: colors.ink, textAlign: "center" },
  sectionHeader: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", paddingHorizontal: 4 },
  sectionTitle: { fontFamily: fonts.semibold, fontSize: 13, color: colors.muted },
  list: { backgroundColor: colors.white, borderRadius: 20, overflow: "hidden" },
  row: { minHeight: 60, flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 12 },
  rowBorder: { borderTopWidth: 1, borderTopColor: colors.warm[100] },
  rowName: { fontFamily: fonts.semibold, fontSize: 15, color: colors.ink },
  rowMeta: { fontFamily: fonts.regular, fontSize: 12, color: colors.muted },
  rowKcal: { fontFamily: fonts.semibold, fontSize: 14, color: colors.ink, ...numeric },
  badge: { fontFamily: fonts.semibold, fontSize: 11, color: colors.primary[700], backgroundColor: colors.primary[100], borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, overflow: "hidden" },
});
