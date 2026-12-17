import { useCallback, useEffect, useState } from "react";
import { View, Text, Pressable, ScrollView, StyleSheet, RefreshControl } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useFocusEffect, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { format, parseISO } from "date-fns";
import { fr } from "date-fns/locale";
import { apiRequest, apiUrl } from "../../src/lib/api";
import { useToday } from "../../src/lib/use-today";
import { compareExpiry, expiryInfo } from "../../src/lib/expiry";
import { capitalize, unitLabel } from "../../src/lib/units";
import { CalorieRing } from "../../src/components/home/CalorieRing";
import { TonightCard, type DinnerPlan } from "../../src/components/home/TonightCard";
import { RecipeSearchSheet } from "../../src/components/home/RecipeSearchSheet";
import { RecipeSheet } from "../../src/components/RecipeSheet";
import { EatNowSheet } from "../../src/components/home/EatNowSheet";
import { PrepQuickList } from "../../src/components/home/PrepQuickList";
import { colors } from "../../src/theme/colors";
import { fonts, numeric } from "../../src/theme/typography";
import { TAB_BAR_SPACE } from "../../src/theme/layout";

interface User {
  first_name: string;
  last_name: string;
  daily_calorie_goal: number;
  daily_protein_goal: number;
  daily_carbs_goal: number;
  daily_fat_goal: number;
}
interface MealPlan extends DinnerPlan { meal_type: string; prep_id?: number | null }
interface PantryItem { id: number; name: string; quantity: number; unit: string; expires_at: string | null; storage?: string; lots?: { quantity: number; expires_at: string | null }[] }
/**
 * Quantité qui arrive à la date affichée : celle des lots à la date la plus proche
 * (100 g au 4 sur 500 g, le reste au 12), ou toute la quantité sans détail par lot.
 */
const dueQuantity = (item: { quantity: number; expires_at: string | null; lots?: { quantity: number; expires_at: string | null }[] }) =>
  item.lots?.length
    ? item.lots.filter((lot) => lot.expires_at === item.expires_at).reduce((sum, lot) => sum + Number(lot.quantity), 0)
    : Number(item.quantity);
/** meals / pantry à null : non chargés — un planning en erreur n'est jamais « rien de prévu » (on proposerait un 2e dîner) */
interface HomeData { day: string; user: User | null; meals: MealPlan[] | null; totals: { calories: number; protein: number; carbs: number; fat: number } | null; pantry: PantryItem[] | null }

const MEAL_LABELS: Record<string, string> = { "petit-dejeuner": "Petit-déjeuner", dejeuner: "Déjeuner", diner: "Dîner", collation: "Collation" };
const MEAL_ORDER = ["petit-dejeuner", "dejeuner", "collation", "diner"];
const json = (res: Response) => (res.ok ? res.json().catch(() => null) : null);
/** Liste attendue : une réponse en erreur ou mal formée est un échec (null), pas une liste vide. */
const listOrNull = async (res: Response) => {
  const data = res.ok ? await res.json().catch(() => null) : null;
  return Array.isArray(data) ? data : null;
};

export default function HomeScreen() {
  const router = useRouter();
  const today = useToday();
  const [data, setData] = useState<HomeData | null>(null);
  const [revision, setRevision] = useState(0);
  const reload = useCallback(() => setRevision((n) => n + 1), []);
  const [refreshing, setRefreshing] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [eatNowOpen, setEatNowOpen] = useState(false);
  const [recipe, setRecipe] = useState<{ id: number; portions: number } | null>(null);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let active = true;
    // Chaque bloc échoue seul (null) : une coupure sur l'un ne laisse pas tout l'accueil en chargement
    Promise.all([
      apiRequest(apiUrl("/api/users")).then(json).catch(() => null),
      apiRequest(apiUrl(`/api/meal-plans?startDate=${today}&endDate=${today}`)).then(listOrNull).catch(() => null),
      apiRequest(apiUrl(`/api/daily-logs?date=${today}`)).then(listOrNull).catch(() => null),
      apiRequest(apiUrl("/api/pantry")).then(listOrNull).catch(() => null),
    ])
      .then(([user, meals, logs, pantry]) => {
        if (!active) return;
        const totals = logs?.[0];
        setData({
          day: today,
          user,
          meals,
          // null : totaux non chargés → « Total indisponible », jamais un faux 0
          totals: logs ? { calories: Number(totals?.calories ?? 0), protein: Number(totals?.protein ?? 0), carbs: Number(totals?.carbs ?? 0), fat: Number(totals?.fat ?? 0) } : null,
          pantry,
        });
      })
      .catch(() => undefined)
      .finally(() => { if (active) setRefreshing(false); });
    return () => { active = false; };
  }, [today, revision]);

  // Recharge en revenant sur l'onglet (repas mangé dans le planning, saisie du journal…)
  useFocusEffect(reload);

  const current = data?.day === today ? data : null;
  const user = current?.user ?? null;
  const plansFailed = !!current && current.meals === null;
  const pantryFailed = !!current && current.pantry === null;
  const retry = () => { setRefreshing(true); reload(); };
  const dinner = current?.meals?.find((meal) => meal.meal_type === "diner") ?? null;
  const otherMeals = (current?.meals ?? []).filter((meal) => meal.id !== dinner?.id)
    .sort((a, b) => MEAL_ORDER.indexOf(a.meal_type) - MEAL_ORDER.indexOf(b.meal_type));
  const soon = (current?.pantry ?? [])
    .filter((item) => (item.storage ?? "frais") === "frais" && Number(item.quantity) > 0)
    .map((item) => ({ item, info: expiryInfo(item.expires_at, today) }))
    .filter(({ info }) => info.status === "soon" || info.status === "expired")
    .sort((a, b) => compareExpiry(a.item.expires_at, b.item.expires_at));
  const evening = new Date().getHours() >= 18;
  const initials = `${user?.first_name?.[0] ?? ""}${user?.last_name?.[0] ?? ""}`.toUpperCase();

  return (
    <SafeAreaView style={s.container} edges={["top"]}>
      <ScrollView
        contentContainerStyle={s.content}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); reload(); }} tintColor={colors.primary[500]} />}
      >
        <View style={s.header}>
          <View style={{ flex: 1 }}>
            <Text style={s.date}>{capitalize(format(parseISO(today), "EEEE d MMMM", { locale: fr }))}</Text>
            <Text style={s.title} numberOfLines={1} accessibilityRole="header">{evening ? "Bonsoir" : "Bonjour"} {user?.first_name ?? ""}</Text>
          </View>
          <Pressable onPress={() => setSearchOpen(true)} accessibilityLabel="Rechercher une recette" accessibilityRole="button" style={s.roundButton}>
            <Ionicons name="search" size={20} color={colors.ink} />
          </Pressable>
          <Pressable onPress={() => router.push("/profile")} accessibilityLabel="Mon profil" accessibilityRole="button" style={s.avatar}>
            <Text style={s.avatarText}>{initials || "?"}</Text>
          </Pressable>
        </View>

        {notice ? <Text style={s.notice} accessibilityLiveRegion="polite">{notice}</Text> : null}

        <CalorieRing
          loading={!current}
          consumed={current?.totals ?? null}
          onRetry={() => { setRefreshing(true); reload(); }}
          retrying={refreshing}
          goals={{ calories: user?.daily_calorie_goal || 2000, protein: user?.daily_protein_goal || 50, carbs: user?.daily_carbs_goal || 250, fat: user?.daily_fat_goal || 70 }}
        />

        <Pressable onPress={() => { setNotice(""); setEatNowOpen(true); }} accessibilityRole="button" style={({ pressed }) => [s.eatNow, pressed && { transform: [{ scale: 0.98 }] }]}>
          <Ionicons name="restaurant" size={22} color={colors.white} />
          <View style={{ flex: 1 }}>
            <Text style={s.eatNowTitle}>Que puis-je manger maintenant ?</Text>
            <Text style={s.eatNowMeta}>Selon votre journée et votre garde-manger</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.white} />
        </Pressable>

        <View style={s.section}>
          <Text style={s.sectionTitle} accessibilityRole="header">Ce soir</Text>
          {plansFailed ? (
            <Unavailable text="Planning indisponible : impossible de savoir si un dîner est prévu." onRetry={retry} retrying={refreshing} />
          ) : (
            <TonightCard dinner={dinner} today={today} loading={!current} onChanged={reload} onOpenRecipe={(id, portions) => setRecipe({ id, portions })} />
          )}
        </View>

        <PrepQuickList today={today} revision={revision} onEaten={(message) => { setNotice(message); reload(); }} onManage={() => router.push("/calendrier")} />

        {otherMeals.length > 0 && (
          <View style={s.section}>
            <View style={s.sectionHeader}>
              <Text style={s.sectionTitle} accessibilityRole="header">Aujourd'hui</Text>
              <Pressable onPress={() => router.push("/calendrier")} hitSlop={8}><Text style={s.link}>Planning</Text></Pressable>
            </View>
            <View style={s.list}>
              {otherMeals.map((meal, index) => (
                <MealRow key={meal.id} meal={meal} first={index === 0} onChanged={reload} onOpen={() => setRecipe({ id: meal.recipe_id, portions: meal.planned_portions })} />
              ))}
            </View>
          </View>
        )}

        {pantryFailed && (
          <View style={s.section}>
            <Text style={s.sectionTitle} accessibilityRole="header">À consommer bientôt</Text>
            <Unavailable text="Garde-manger indisponible pour le moment." onRetry={retry} retrying={refreshing} />
          </View>
        )}

        {soon.length > 0 && (
          <View style={s.section}>
            <View style={s.sectionHeader}>
              <Text style={s.sectionTitle} accessibilityRole="header">À consommer bientôt</Text>
              <Pressable onPress={() => router.push("/garde-manger")} hitSlop={8}><Text style={s.link}>Tout voir</Text></Pressable>
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10, paddingHorizontal: 20 }} style={{ marginHorizontal: -20 }}>
              {soon.map(({ item, info }) => (
                <View key={item.id} style={s.soonCard}>
                  <Text style={s.soonName}>{item.name}</Text>
                  <Text style={[s.soonQty, numeric]}>{dueQuantity(item).toLocaleString("fr-FR")} {unitLabel(item.unit, dueQuantity(item))}</Text>
                  <Text style={s.soonBadge}>{info.status === "expired" ? "Date dépassée" : capitalize(info.label.replace("Expire ", ""))}</Text>
                </View>
              ))}
            </ScrollView>
          </View>
        )}

        <View style={s.shortcuts}>
          {[
            { href: "/suggestions-recettes", label: "Idées de dîner", icon: "sparkles-outline" as const },
            { href: "/mes-recettes", label: "Mes recettes", icon: "book-outline" as const },
            { href: "/creation-recette", label: "Créer une recette", icon: "add-circle-outline" as const },
            { href: "/pense-bete", label: "Pense-bête", icon: "clipboard-outline" as const },
            { href: "/progression", label: "Ma progression", icon: "trending-up-outline" as const },
            { href: "/gaspillage", label: "Gaspillage", icon: "leaf-outline" as const },
          ].map((shortcut) => (
            <Pressable key={shortcut.href} onPress={() => router.push(shortcut.href as never)} accessibilityRole="button"
              style={({ pressed }) => [s.shortcut, pressed && { transform: [{ scale: 0.98 }] }]}>
              <Ionicons name={shortcut.icon} size={18} color={colors.primary[500]} />
              <Text style={s.shortcutText}>{shortcut.label}</Text>
            </Pressable>
          ))}
        </View>
      </ScrollView>

      <RecipeSearchSheet open={searchOpen} today={today} onClose={() => setSearchOpen(false)} onPlanned={(message) => { setNotice(message); reload(); }} />
      <EatNowSheet open={eatNowOpen} today={today} onClose={() => setEatNowOpen(false)} onAdded={(message) => { setNotice(message); reload(); }}
        onOpenRecipe={(id, portions) => setRecipe({ id, portions })} onMoreIdeas={() => router.push("/suggestions-recettes")} />
      <RecipeSheet recipeId={recipe?.id ?? null} portions={recipe?.portions} onClose={() => setRecipe(null)} />
    </SafeAreaView>
  );
}

/** Repas du jour autre que le dîner : « J'ai mangé » en un appui, affiché aussitôt. */
function MealRow({ meal, first, onChanged, onOpen }: { meal: MealPlan; first: boolean; onChanged: () => void; onOpen: () => void }) {
  const [optimistic, setOptimistic] = useState<number | null>(null);
  const [error, setError] = useState(false);
  const consumed = optimistic ?? meal.consumed_portions;
  const portions = consumed || meal.planned_portions;

  const eat = async () => {
    setOptimistic(meal.planned_portions);
    setError(false);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    try {
      const res = await apiRequest(apiUrl("/api/meal-plans"), { method: "PATCH", body: JSON.stringify({ id: meal.id, portions: meal.planned_portions }) });
      if (!res.ok) throw new Error();
      onChanged();
    } catch {
      setOptimistic(null);
      setError(true);
    }
  };

  return (
    <View style={[s.row, !first && s.rowBorder]}>
      <Pressable style={{ flex: 1, gap: 2 }} onPress={onOpen} accessibilityRole="button">
        <Text style={s.rowMeal}>{MEAL_LABELS[meal.meal_type] ?? meal.meal_type}</Text>
        <Text style={s.rowName} numberOfLines={2}>{meal.recipe_name}</Text>
        <Text style={[s.rowMeta, numeric]}>{portions.toLocaleString("fr-FR")} portion{portions > 1 ? "s" : ""} · {Math.round(meal.calories * portions)} kcal{meal.prep_id ? " · déjà cuisiné" : ""}</Text>
        {error && <Text style={s.rowError}>Non enregistré, réessayez.</Text>}
      </Pressable>
      {consumed > 0 ? (
        <View style={s.eaten}><Ionicons name="checkmark" size={16} color={colors.primary[500]} /><Text style={s.eatenText}>Mangé</Text></View>
      ) : (
        <Pressable onPress={eat} accessibilityRole="button" style={({ pressed }) => [s.eatButton, pressed && { transform: [{ scale: 0.97 }] }]}>
          <Text style={s.eatText}>J'ai mangé</Text>
        </Pressable>
      )}
    </View>
  );
}

/** Bloc non chargé (erreur serveur ou réseau) : dit ce qui manque, avec Réessayer. */
function Unavailable({ text, onRetry, retrying }: { text: string; onRetry: () => void; retrying: boolean }) {
  return (
    <View style={s.unavailable} accessibilityRole="alert">
      <Text style={s.unavailableText}>{text}</Text>
      <Pressable onPress={onRetry} disabled={retrying} accessibilityRole="button" style={[s.unavailableButton, retrying && { opacity: 0.5 }]}>
        <Text style={s.unavailableButtonText}>{retrying ? "…" : "Réessayer"}</Text>
      </Pressable>
    </View>
  );
}

const s = StyleSheet.create({
  eatNow: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 60, borderRadius: 20, backgroundColor: colors.primary[500], paddingHorizontal: 16, paddingVertical: 12 },
  eatNowTitle: { fontFamily: fonts.semibold, fontSize: 15, color: colors.white },
  eatNowMeta: { fontFamily: fonts.regular, fontSize: 13, color: colors.white, opacity: 0.9 },
  unavailable: { flexDirection: "row", alignItems: "center", gap: 12, borderRadius: 20, backgroundColor: colors.white, paddingHorizontal: 16, paddingVertical: 14 },
  unavailableText: { flex: 1, fontFamily: fonts.regular, fontSize: 14, color: colors.muted },
  unavailableButton: { height: 40, borderRadius: 999, backgroundColor: colors.primary[100], paddingHorizontal: 16, justifyContent: "center" },
  unavailableButtonText: { fontFamily: fonts.semibold, fontSize: 14, color: colors.primary[700] },
  container: { flex: 1, backgroundColor: colors.warm[50] },
  content: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: TAB_BAR_SPACE, gap: 24 },
  header: { flexDirection: "row", alignItems: "center", gap: 8 },
  date: { fontFamily: fonts.regular, fontSize: 13, color: colors.muted },
  title: { fontFamily: fonts.display, fontSize: 30, color: colors.ink, letterSpacing: -0.5 },
  roundButton: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.white, alignItems: "center", justifyContent: "center" },
  avatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.primary[500], alignItems: "center", justifyContent: "center" },
  avatarText: { fontFamily: fonts.semibold, fontSize: 14, color: colors.white },
  notice: { fontFamily: fonts.medium, fontSize: 14, color: colors.primary[700], backgroundColor: colors.primary[100], borderRadius: 16, padding: 12, overflow: "hidden" },
  section: { gap: 12 },
  sectionHeader: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between" },
  sectionTitle: { fontFamily: fonts.displaySemibold, fontSize: 20, color: colors.ink },
  link: { fontFamily: fonts.semibold, fontSize: 13, color: colors.primary[500] },
  list: { backgroundColor: colors.white, borderRadius: 20, overflow: "hidden" },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 12 },
  rowBorder: { borderTopWidth: 1, borderTopColor: colors.warm[100] },
  rowMeal: { fontFamily: fonts.semibold, fontSize: 12, color: colors.primary[700] },
  rowName: { fontFamily: fonts.semibold, fontSize: 15, color: colors.ink },
  rowMeta: { fontFamily: fonts.regular, fontSize: 12, color: colors.muted },
  rowError: { fontFamily: fonts.medium, fontSize: 12, color: colors.accent[700] },
  eaten: { flexDirection: "row", alignItems: "center", gap: 4 },
  eatenText: { fontFamily: fonts.semibold, fontSize: 12, color: colors.primary[500] },
  eatButton: { height: 40, borderRadius: 999, backgroundColor: colors.primary[500], paddingHorizontal: 14, justifyContent: "center" },
  eatText: { fontFamily: fonts.semibold, fontSize: 13, color: colors.white },
  soonCard: { minWidth: 136, backgroundColor: colors.white, borderRadius: 18, paddingHorizontal: 14, paddingVertical: 12, gap: 6 },
  soonName: { fontFamily: fonts.semibold, fontSize: 15, color: colors.ink },
  soonQty: { fontFamily: fonts.regular, fontSize: 12, color: colors.muted },
  soonBadge: { alignSelf: "flex-start", fontFamily: fonts.semibold, fontSize: 12, color: colors.accent[700], backgroundColor: colors.accent[100], borderRadius: 999, paddingHorizontal: 10, paddingVertical: 2, overflow: "hidden" },
  shortcuts: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  shortcut: { flexGrow: 1, flexBasis: "45%", minHeight: 52, flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: colors.white, borderRadius: 18, paddingHorizontal: 16 },
  shortcutText: { fontFamily: fonts.semibold, fontSize: 14, color: colors.ink },
});
