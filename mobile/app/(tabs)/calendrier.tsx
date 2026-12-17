import { useCallback, useEffect, useRef, useState } from "react";
import { View, Text, Pressable, ScrollView, StyleSheet, RefreshControl } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { addDays, addWeeks, format, parseISO, startOfWeek } from "date-fns";
import { fr } from "date-fns/locale";
import { apiRequest, apiUrl } from "../../src/lib/api";
import { useToday } from "../../src/lib/use-today";
import { capitalize } from "../../src/lib/units";
import { pantryNotice } from "../../src/lib/pantry-notice";
import { RecipeSheet } from "../../src/components/RecipeSheet";
import { RecipeSearchSheet } from "../../src/components/home/RecipeSearchSheet";
import { MealActionsSheet, type PlannedMeal } from "../../src/components/planning/MealActionsSheet";
import { PrepSheet, UseByBadge } from "../../src/components/planning/PrepSheet";
import { portionsText, prepSummary, type MealPrep, type PrepStorage } from "../../src/lib/meal-prep";
import { Toast, type ToastAction } from "../../src/components/ui/Toast";
import { requestFor, type PendingRequest } from "../../src/lib/request-id";
import { colors } from "../../src/theme/colors";
import { fonts, numeric } from "../../src/theme/typography";
import { TAB_BAR_SPACE } from "../../src/theme/layout";

const MEAL_LABELS: Record<string, string> = { "petit-dejeuner": "Petit-déjeuner", dejeuner: "Déjeuner", collation: "Collation", diner: "Dîner" };
const MEAL_ORDER = ["petit-dejeuner", "dejeuner", "collation", "diner"];

const iso = (date: Date) => format(date, "yyyy-MM-dd");
const portionsLabel = (value: number) => `${value.toLocaleString("fr-FR")} portion${value > 1 ? "s" : ""}`;
const kcal = (value: number) => Math.round(value).toLocaleString("fr-FR");

export default function PlanningScreen() {
  const router = useRouter();
  const today = useToday();
  const [weekStart, setWeekStart] = useState(() => iso(startOfWeek(parseISO(today), { weekStartsOn: 1 })));
  const [pickedDay, setPickedDay] = useState<string | null>(null);
  const [data, setData] = useState<{ week: string; meals: PlannedMeal[] } | null>(null);
  const [toBuy, setToBuy] = useState<{ week: string; count: number } | null>(null);
  const [revision, setRevision] = useState(0);
  const reload = useCallback(() => setRevision((n) => n + 1), []);
  const [refreshing, setRefreshing] = useState(false);
  // Portions mangées affichées tout de suite (mise à jour optimiste), avant la réponse du serveur
  const [optimistic, setOptimistic] = useState<Record<number, number>>({});
  const [toast, setToast] = useState<{ message: string; detail?: string; actions: ToastAction[] } | null>(null);
  const [actionsMeal, setActionsMeal] = useState<PlannedMeal | null>(null);
  const [recipe, setRecipe] = useState<{ id: number; portions: number } | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const dismissToast = useCallback(() => setToast(null), []);
  const [preps, setPreps] = useState<MealPrep[] | null>(null);
  const [prepOpen, setPrepOpen] = useState<number | null>(null);

  // Repas ouvert depuis le journal (?jour=AAAA-MM-JJ&repas=id) : sa semaine, son jour, puis sa fiche.
  // Ajustement pendant le rendu (et non dans un effet) quand la demande change.
  const { jour, repas } = useLocalSearchParams<{ jour?: string; repas?: string }>();
  const requestKey = jour && /^\d{4}-\d{2}-\d{2}$/.test(jour) ? `${jour}|${repas ?? ""}` : null;
  const [seenRequest, setSeenRequest] = useState<string | null>(null);
  const [pendingMeal, setPendingMeal] = useState<number | null>(null);
  if (requestKey !== seenRequest) {
    setSeenRequest(requestKey);
    if (requestKey && jour) {
      setWeekStart(iso(startOfWeek(parseISO(jour), { weekStartsOn: 1 })));
      setPickedDay(jour);
      setPendingMeal(Number(repas) || null);
    }
  }
  // La demande est consommée : revenir sur l'onglet plus tard ne la rejoue pas
  useEffect(() => {
    if (requestKey) router.setParams({ jour: undefined, repas: undefined });
  }, [requestKey, router]);

  const days = Array.from({ length: 7 }, (_, i) => iso(addDays(parseISO(weekStart), i)));
  const weekEnd = days[6];
  const selected = pickedDay && days.includes(pickedDay) ? pickedDay : days.includes(today) ? today : weekStart;

  useEffect(() => {
    let active = true;
    apiRequest(apiUrl(`/api/meal-plans?startDate=${weekStart}&endDate=${weekEnd}`))
      .then((res) => (res.ok ? res.json() : []))
      .then((meals) => {
        if (!active) return;
        setData({ week: weekStart, meals: Array.isArray(meals) ? meals : [] });
        setOptimistic({});
      })
      .catch(() => { if (active) setData({ week: weekStart, meals: [] }); })
      .finally(() => { if (active) setRefreshing(false); });
    apiRequest(apiUrl(`/api/shopping-list?startDate=${weekStart}&endDate=${weekEnd}&today=${today}`))
      .then((res) => (res.ok ? res.json() : []))
      .then((items) => { if (active) setToBuy({ week: weekStart, count: Array.isArray(items) ? items.length : 0 }); })
      .catch(() => undefined);
    apiRequest(apiUrl(`/api/meal-preps?today=${today}`))
      .then((res) => (res.ok ? res.json() : null))
      .then((list) => { if (active) setPreps(Array.isArray(list) ? list : null); })
      .catch(() => { if (active) setPreps(null); });
    return () => { active = false; };
  }, [weekStart, weekEnd, revision, today]);

  // Recharge en revenant sur l'onglet (repas mangé depuis l'accueil…)
  useFocusEffect(reload);

  const loading = data?.week !== weekStart;
  // Fiche du repas demandé, dès que sa semaine est chargée
  if (pendingMeal !== null && !loading) {
    const target = data!.meals.find((meal) => meal.id === pendingMeal);
    setPendingMeal(null);
    if (target) setActionsMeal(target);
  }
  const meals = (loading ? [] : data!.meals).map((meal) => ({ ...meal, consumed_portions: optimistic[meal.id] ?? meal.consumed_portions }));
  const mealsOf = (day: string) => meals.filter((meal) => meal.date === day)
    .sort((a, b) => MEAL_ORDER.indexOf(a.meal_type) - MEAL_ORDER.indexOf(b.meal_type));
  const dayMeals = mealsOf(selected);
  const dayKcal = dayMeals.reduce((sum, meal) => sum + meal.calories * (meal.consumed_portions || meal.planned_portions), 0);
  const canEat = selected <= today;
  const plannedDays = days.filter((day) => mealsOf(day).length > 0).length;
  const weekKcal = meals.reduce((sum, meal) => sum + meal.calories * meal.planned_portions, 0);

  const savePortions = async (meal: PlannedMeal, portions: number, confirm = true) => {
    const previous = meal.consumed_portions;
    setOptimistic((current) => ({ ...current, [meal.id]: portions }));
    if (portions > 0) Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    try {
      const res = await apiRequest(apiUrl("/api/meal-plans"), { method: "PATCH", body: JSON.stringify({ id: meal.id, portions, today }) });
      if (!res.ok) throw new Error();
      const result = await res.json().catch(() => ({}));
      if (confirm) {
        setToast(portions > 0
          ? {
              message: `${portionsLabel(portions)} ${portions > 1 ? "enregistrées" : "enregistrée"}`,
              detail: (!meal.prep_id && pantryNotice(portions, result.pantry)) || undefined,
              actions: [
                { label: "Modifier", onPress: () => setActionsMeal({ ...meal, consumed_portions: portions }) },
                { label: "Annuler", onPress: () => savePortions({ ...meal, consumed_portions: portions }, 0, false) },
              ],
            }
          : { message: "Repas marqué comme non mangé", detail: (!meal.prep_id && pantryNotice(0, result.pantry)) || undefined, actions: [] });
      }
      reload();
    } catch {
      setOptimistic((current) => ({ ...current, [meal.id]: previous }));
      setToast({ message: "Le repas n'a pas pu être enregistré. Réessayez.", actions: [] });
    }
  };

  /** « J'ai cuisiné plus » : identifiant gardé tant que la demande n'a pas abouti (renvoi après coupure sans doublon) */
  // Référence, pas un état : « Réessayer » (fonction gardée par le message) relit l'identifiant en cours
  const cookRequest = useRef<PendingRequest | null>(null);
  const cookMore = async (meal: PlannedMeal, portions: number, storage: PrepStorage) => {
    setActionsMeal(null);
    cookRequest.current = requestFor(cookRequest.current, { meal_plan_id: meal.id, portions, storage });
    const requestId = cookRequest.current.id;
    try {
      const res = await apiRequest(apiUrl("/api/meal-preps"), {
        method: "POST",
        body: JSON.stringify({ request_id: requestId, meal_plan_id: meal.id, portions, storage, today }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setToast({ message: body?.error ?? "Le plat n’a pas pu être enregistré. Réessayez.", actions: res.status >= 500 ? [{ label: "Réessayer", onPress: () => cookMore(meal, portions, storage) }] : [] });
        if (res.status < 500) cookRequest.current = null;
        return;
      }
      cookRequest.current = null;
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      const kept = body.prep.remaining;
      setToast({
        message: `${portionsText(kept)} ${kept > 1 ? "gardées" : "gardée"} ${storage === "congelateur" ? "au congélateur" : "au frais"}`,
        detail: pantryNotice(portions, body.pantry) || undefined,
        actions: [{ label: "Annuler", onPress: () => cancelPrep(body.prep.id) }],
      });
      reload();
    } catch {
      setToast({ message: "Pas de connexion : réessayez, le plat ne sera pas compté deux fois.", actions: [{ label: "Réessayer", onPress: () => cookMore(meal, portions, storage) }] });
    }
  };

  /** « Annuler » juste après « J'ai cuisiné plus » : un échec est signalé (le plat serait resté) */
  const cancelPrep = async (prepId: number) => {
    const res = await apiRequest(apiUrl(`/api/meal-preps?id=${prepId}`), { method: "DELETE" }).catch(() => null);
    // Introuvable : déjà annulé (par exemple depuis un autre appareil)
    if (res && (res.ok || res.status === 404)) {
      setToast({ message: "Plat annulé : le garde-manger ne compte plus que les portions mangées.", actions: [] });
    } else {
      setToast({
        message: res ? "Le plat n’a pas pu être annulé." : "Pas de connexion : le plat n’a pas été annulé.",
        actions: [{ label: "Réessayer", onPress: () => cancelPrep(prepId) }],
      });
    }
    reload();
  };

  const removeMeal = async (meal: PlannedMeal) => {
    setActionsMeal(null);
    const res = await apiRequest(apiUrl(`/api/meal-plans?id=${meal.id}`), { method: "DELETE" }).catch(() => null);
    setToast({ message: res?.ok ? `« ${meal.recipe_name} » retiré du planning` : "Le repas n'a pas pu être retiré.", actions: [] });
    reload();
  };

  const moveWeek = (delta: number) => {
    setWeekStart(iso(addWeeks(parseISO(weekStart), delta)));
    setPickedDay(null);
  };

  return (
    <SafeAreaView style={s.container} edges={["top"]}>
      <ScrollView
        contentContainerStyle={s.content}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); reload(); }} tintColor={colors.primary[500]} />}
      >
        <View style={s.header}>
          <View style={{ flex: 1 }}>
            <Text style={s.title} accessibilityRole="header">Planning</Text>
            <Text style={s.subtitle}>Semaine du {format(parseISO(weekStart), "d MMMM", { locale: fr })}</Text>
          </View>
          <Pressable onPress={() => moveWeek(-1)} accessibilityLabel="Semaine précédente" accessibilityRole="button" style={s.round}>
            <Ionicons name="chevron-back" size={18} color={colors.ink} />
          </Pressable>
          <Pressable onPress={() => moveWeek(1)} accessibilityLabel="Semaine suivante" accessibilityRole="button" style={s.round}>
            <Ionicons name="chevron-forward" size={18} color={colors.ink} />
          </Pressable>
        </View>

        <View style={s.strip} accessibilityRole="tablist">
          {days.map((day) => {
            const on = day === selected;
            const planned = mealsOf(day).length > 0;
            return (
              <Pressable
                key={day}
                onPress={() => { Haptics.selectionAsync().catch(() => undefined); setPickedDay(day); }}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}
                aria-selected={on}
                accessibilityLabel={`${capitalize(format(parseISO(day), "EEEE d MMMM", { locale: fr }))}${planned ? ", repas prévus" : ""}${day === today ? ", aujourd'hui" : ""}`}
                style={({ pressed }) => [s.day, on && s.dayOn, day === today && !on && s.dayToday, pressed && { transform: [{ scale: 0.95 }] }]}
              >
                <Text style={[s.dayName, on && s.dayTextOn]}>{capitalize(format(parseISO(day), "EEE", { locale: fr })).replace(".", "")}</Text>
                <Text style={[s.dayNum, numeric, on && s.dayTextOn]}>{format(parseISO(day), "d")}</Text>
                <View style={[s.dot, { backgroundColor: planned ? (on ? colors.white : colors.primary[500]) : "transparent" }]} />
              </Pressable>
            );
          })}
        </View>

        <View style={{ gap: 12 }}>
          <View style={s.sectionHeader}>
            <Text style={s.sectionTitle} accessibilityRole="header">
              {selected === today ? "Aujourd'hui" : capitalize(format(parseISO(selected), "EEEE d MMMM", { locale: fr }))}
            </Text>
            {!loading && dayMeals.length > 0 && <Text style={[s.muted, numeric]}>{kcal(dayKcal)} kcal</Text>}
          </View>

          {loading ? (
            [0, 1].map((i) => <View key={i} style={[s.mealCard, { height: 80, opacity: 0.6 }]} />)
          ) : dayMeals.length === 0 ? (
            <View style={s.empty}><Text style={s.muted}>Rien de prévu ce jour-là.</Text></View>
          ) : (
            dayMeals.map((meal) => {
              const eaten = meal.consumed_portions > 0;
              const highlight = canEat && !eaten && meal.meal_type === "diner" && selected === today;
              const portions = meal.consumed_portions || meal.planned_portions;
              return (
                <View key={meal.id} style={[s.mealCard, highlight && s.mealHighlight]}>
                  <Pressable style={{ flex: 1, gap: 2 }} onPress={() => setRecipe({ id: meal.recipe_id, portions })} accessibilityRole="button">
                    <Text style={s.mealType}>{MEAL_LABELS[meal.meal_type] ?? meal.meal_type}</Text>
                    <Text style={s.mealName} numberOfLines={2}>{meal.recipe_name}</Text>
                    <Text style={[s.mealMeta, numeric]}>{portionsLabel(portions)} · {kcal(meal.calories * portions)} kcal{meal.prep_id ? " · déjà cuisiné" : ""}</Text>
                  </Pressable>
                  {eaten ? (
                    <View style={s.eaten}><Ionicons name="checkmark" size={16} color={colors.primary[500]} /><Text style={s.eatenText}>Mangé</Text></View>
                  ) : canEat ? (
                    <Pressable onPress={() => savePortions(meal, meal.planned_portions)} accessibilityRole="button" style={({ pressed }) => [s.eat, pressed && { transform: [{ scale: 0.97 }] }]}>
                      <Text style={s.eatText}>J'ai mangé</Text>
                    </Pressable>
                  ) : null}
                  <Pressable onPress={() => setActionsMeal(meal)} accessibilityLabel={`Options de ${meal.recipe_name}`} accessibilityRole="button" style={s.more} hitSlop={6}>
                    <Ionicons name="ellipsis-horizontal" size={20} color={colors.muted} />
                  </Pressable>
                </View>
              );
            })
          )}

          <View style={{ flexDirection: "row", gap: 10 }}>
            <Pressable onPress={() => setSearchOpen(true)} accessibilityRole="button" style={s.add}>
              <Ionicons name="add" size={18} color={colors.ink} />
              <Text style={s.addText}>Ajouter un repas</Text>
            </Pressable>
            {canEat && (
              <Pressable onPress={() => router.push({ pathname: "/journal-alimentaire", params: { date: selected } })} accessibilityRole="button" style={s.journal}>
                <Ionicons name="create-outline" size={18} color={colors.primary[500]} />
                <Text style={s.addText}>Journal</Text>
              </Pressable>
            )}
          </View>
        </View>

        {preps && preps.length > 0 && (
          <View style={{ gap: 12 }}>
            <Text style={s.sectionTitle} accessibilityRole="header">Déjà cuisiné</Text>
            {preps.map((prep) => (
              <Pressable key={prep.id} onPress={() => setPrepOpen(prep.id)} accessibilityRole="button" style={({ pressed }) => [s.prepCard, pressed && { opacity: 0.85 }]}>
                <View style={s.prepIcon}><Ionicons name="restaurant-outline" size={20} color={colors.primary[700]} /></View>
                <View style={{ flex: 1, gap: 4 }}>
                  <Text style={s.mealName} numberOfLines={2}>{prep.recipe_name}</Text>
                  <Text style={s.mealMeta}>{prepSummary(prep)}</Text>
                  <UseByBadge prep={prep} today={today} />
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.muted} />
              </Pressable>
            ))}
          </View>
        )}

        <View style={s.summary}>
          <View style={s.summaryRow}>
            <Text style={s.summaryTitle}>Semaine du {format(parseISO(weekStart), "d MMM", { locale: fr })}</Text>
            <Text style={s.summaryMuted}>{loading ? "…" : `${meals.length} repas prévu${meals.length > 1 ? "s" : ""}`}</Text>
          </View>
          {!loading && plannedDays > 0 && <Text style={[s.summaryMuted, numeric]}>≈ {kcal(weekKcal / plannedDays)} kcal prévues par jour planifié</Text>}
          <Pressable onPress={() => router.push({ pathname: "/garde-manger", params: { onglet: "courses" } })} accessibilityRole="button" style={s.shopping}>
            <Ionicons name="cart-outline" size={18} color={colors.ink} />
            <Text style={s.shoppingText}>À acheter{toBuy?.week === weekStart ? ` · ${toBuy.count} article${toBuy.count > 1 ? "s" : ""}` : ""}</Text>
          </Pressable>
          <Pressable onPress={() => router.push("/pense-bete")} accessibilityRole="button" style={s.memo}>
            <Ionicons name="clipboard-outline" size={16} color={colors.warm[300]} />
            <Text style={s.memoText}>Pense-bête</Text>
          </Pressable>
        </View>
      </ScrollView>

      <MealActionsSheet
        meal={actionsMeal}
        canEat={actionsMeal ? actionsMeal.date <= today : false}
        onClose={() => setActionsMeal(null)}
        onOpenRecipe={(meal) => { setActionsMeal(null); setRecipe({ id: meal.recipe_id, portions: meal.consumed_portions || meal.planned_portions }); }}
        onSavePortions={(meal, portions) => { setActionsMeal(null); savePortions(meal, portions); }}
        onRemove={removeMeal}
        onCookMore={cookMore}
      />
      <PrepSheet
        prep={preps?.find((prep) => prep.id === prepOpen) ?? null}
        today={today}
        initialDay={selected}
        onClose={() => setPrepOpen(null)}
        onDone={(message) => { setPrepOpen(null); setToast({ message, actions: [] }); reload(); }}
      />
      <RecipeSheet recipeId={recipe?.id ?? null} portions={recipe?.portions} onClose={() => setRecipe(null)} />
      <RecipeSearchSheet open={searchOpen} today={today} days={days} initialDay={selected} onClose={() => setSearchOpen(false)}
        onPlanned={(message) => { setToast({ message, actions: [] }); reload(); }} />
      <Toast message={toast?.message ?? null} detail={toast?.detail} actions={toast?.actions} onDismiss={dismissToast} />
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.warm[50] },
  content: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: TAB_BAR_SPACE, gap: 22 },
  header: { flexDirection: "row", alignItems: "center", gap: 8 },
  title: { fontFamily: fonts.display, fontSize: 30, color: colors.ink, letterSpacing: -0.5 },
  subtitle: { fontFamily: fonts.regular, fontSize: 13, color: colors.muted },
  round: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.white, alignItems: "center", justifyContent: "center" },
  strip: { flexDirection: "row", gap: 6 },
  day: { flex: 1, height: 72, borderRadius: 18, backgroundColor: colors.white, alignItems: "center", justifyContent: "center", gap: 2 },
  dayOn: { backgroundColor: colors.primary[500] },
  dayToday: { borderWidth: 1.5, borderColor: colors.primary[500] },
  dayName: { fontFamily: fonts.medium, fontSize: 11, color: colors.muted },
  dayNum: { fontFamily: fonts.semibold, fontSize: 17, color: colors.ink },
  dayTextOn: { color: colors.white },
  dot: { width: 5, height: 5, borderRadius: 3 },
  sectionHeader: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between" },
  sectionTitle: { fontFamily: fonts.displaySemibold, fontSize: 20, color: colors.ink },
  muted: { fontFamily: fonts.regular, fontSize: 13, color: colors.muted },
  empty: { backgroundColor: colors.white, borderRadius: 20, padding: 20, alignItems: "center" },
  mealCard: { flexDirection: "row", alignItems: "center", gap: 12, backgroundColor: colors.white, borderRadius: 20, padding: 14 },
  prepCard: { flexDirection: "row", alignItems: "center", gap: 14, backgroundColor: colors.white, borderRadius: 20, padding: 14 },
  prepIcon: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.primary[100], alignItems: "center", justifyContent: "center" },
  mealHighlight: { borderWidth: 2, borderColor: colors.primary[500] },
  mealType: { fontFamily: fonts.semibold, fontSize: 12, color: colors.primary[700] },
  mealName: { fontFamily: fonts.semibold, fontSize: 15, color: colors.ink },
  mealMeta: { fontFamily: fonts.regular, fontSize: 12, color: colors.muted },
  eaten: { flexDirection: "row", alignItems: "center", gap: 4 },
  eatenText: { fontFamily: fonts.semibold, fontSize: 12, color: colors.primary[500] },
  eat: { height: 40, borderRadius: 999, backgroundColor: colors.primary[500], paddingHorizontal: 14, justifyContent: "center" },
  eatText: { fontFamily: fonts.semibold, fontSize: 13, color: colors.white },
  more: { width: 32, height: 40, alignItems: "center", justifyContent: "center" },
  add: { flex: 1, height: 52, borderRadius: 20, borderWidth: 1.5, borderStyle: "dashed", borderColor: colors.warm[500], flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  addText: { fontFamily: fonts.semibold, fontSize: 14, color: colors.ink },
  journal: { height: 52, borderRadius: 20, backgroundColor: colors.white, paddingHorizontal: 16, flexDirection: "row", alignItems: "center", gap: 8 },
  summary: { backgroundColor: colors.ink, borderRadius: 24, padding: 18, gap: 12 },
  summaryRow: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: 12 },
  summaryTitle: { fontFamily: fonts.semibold, fontSize: 15, color: colors.white },
  summaryMuted: { fontFamily: fonts.regular, fontSize: 13, color: colors.warm[400] },
  shopping: { height: 48, borderRadius: 999, backgroundColor: colors.white, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  shoppingText: { fontFamily: fonts.semibold, fontSize: 15, color: colors.ink },
  memo: { height: 44, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  memoText: { fontFamily: fonts.semibold, fontSize: 14, color: colors.warm[300] },
});
