import { useCallback, useEffect, useRef, useState } from "react";
import { View, Text, TextInput, Pressable, ScrollView, StyleSheet, RefreshControl, AppState } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { addDays, format, parseISO, startOfWeek } from "date-fns";
import { fr } from "date-fns/locale";
import { apiRequest, apiUrl } from "../../src/lib/api";
import { useToday } from "../../src/lib/use-today";
import { compareExpiry, freshness, type Freshness } from "../../src/lib/expiry";
import { quantityText } from "../../src/lib/units";
import { PantryItemSheet, type PantryLine, type PantryUpdate } from "../../src/components/pantry/PantryItemSheet";
import { AddPantrySheet } from "../../src/components/pantry/AddPantrySheet";
import { AddShoppingExtraSheet } from "../../src/components/shopping/AddShoppingExtraSheet";
import { EditShoppingExtraSheet } from "../../src/components/shopping/EditShoppingExtraSheet";
import { PutAwaySheet } from "../../src/components/shopping/PutAwaySheet";
import { putAwayCandidates } from "../../src/lib/put-away";
import { extraQuantityLabel, type ShoppingExtra } from "../../src/lib/shopping-extras";
import { isItemChecked, type ShoppingCheck } from "../../src/lib/shopping-checks";
import { readShoppingStore, saveShoppingSnapshot } from "../../src/lib/offline-shopping";
import {
  applyPending, dropPending, dropPutAway, flushPendingChecks, pendingCount, queueCheck, readPending, shouldRetry, type PendingCheckInput,
} from "../../src/lib/offline-checks";
import { Toast } from "../../src/components/ui/Toast";
import { colors } from "../../src/theme/colors";
import { fonts, numeric } from "../../src/theme/typography";
import { TAB_BAR_SPACE } from "../../src/theme/layout";

interface ShoppingItem {
  id: number;
  name: string;
  category: string | null;
  unit: string;
  to_buy: number;
  to_check?: boolean;
}

type Tab = "stock" | "courses";

const normalize = (text: string) => text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const groupBy = <T,>(items: T[], key: (item: T) => string) =>
  items.reduce((groups, item) => {
    const name = key(item);
    (groups[name] ??= []).push(item);
    return groups;
  }, {} as Record<string, T[]>);

/** Action proposée dans l'encart « À consommer en priorité » : vérifier d'abord, cuisiner ensuite. */
function priorityAction(state: Freshness, dateType: PantryLine["date_type"]) {
  if (state.expired && dateType === null) return { label: "Vérifier la date", recipe: false };
  if (state.expired && dateType === "dlc") return { label: "Jeter", recipe: false };
  return { label: "Une recette avec", recipe: true };
}

export default function GardeMangerScreen() {
  const router = useRouter();
  const today = useToday();
  // « À acheter » ouvert directement depuis le planning (?onglet=courses)
  const { onglet } = useLocalSearchParams<{ onglet?: string }>();
  const [picked, setPicked] = useState<{ param?: string; tab: Tab } | null>(null);
  const tab: Tab = picked && picked.param === onglet ? picked.tab : onglet === "courses" ? "courses" : "stock";
  const pickTab = (next: Tab) => {
    if (next !== tab) Haptics.selectionAsync().catch(() => undefined);
    setPicked({ param: onglet, tab: next });
  };

  const [search, setSearch] = useState("");
  const [items, setItems] = useState<PantryLine[] | null>(null);
  const [shopping, setShopping] = useState<ShoppingItem[] | null>(null);
  // Articles ajoutés à la main à la liste de la semaine (enregistrés, coches comprises)
  const [extras, setExtras] = useState<ShoppingExtra[]>([]);
  const [addingExtra, setAddingExtra] = useState(false);
  const [editingExtra, setEditingExtra] = useState<ShoppingExtra | null>(null);
  const [extraError, setExtraError] = useState("");
  // Coches enregistrées des ingrédients calculés de la semaine (partagées avec la liste de courses web)
  const [checks, setChecks] = useState<ShoppingCheck[]>([]);
  const [puttingAway, setPuttingAway] = useState(false);
  const [revision, setRevision] = useState(0);
  const reload = useCallback(() => setRevision((n) => n + 1), []);
  const [refreshing, setRefreshing] = useState(false);
  // Aliment ouvert : la fiche suit la ligne rechargée (stock à jour), pas une copie prise à l'ouverture
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const selected = (selectedId !== null && items?.find((line) => line.id === selectedId)) || null;
  const open = (item: PantryLine) => {
    setSelectedId(item.id);
    reload();
  };
  const [adding, setAdding] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const dismissToast = useCallback(() => setToast(null), []);

  const changed = useCallback((message: string, update?: PantryUpdate) => {
    setToast(message);
    // Reflété aussitôt dans la liste, puis confirmé par le rechargement
    if (update) {
      setItems((current) => current && (update.next === null
        ? current.filter((line) => line.id !== update.id)
        : current.map((line) => (line.id === update.id ? { ...line, ...update.next } : line))));
    }
    reload();
  }, [reload]);

  const weekStart = format(startOfWeek(parseISO(today), { weekStartsOn: 1 }), "yyyy-MM-dd");
  const weekEnd = format(addDays(parseISO(weekStart), 6), "yyyy-MM-dd");

  // Erreur ou coupure : on garde le dernier stock affiché (jamais un faux garde-manger vide) et on le signale
  const [stockError, setStockError] = useState(false);
  const [shoppingError, setShoppingError] = useState(false);
  // Semaine de la liste affichée, et hors connexion la date de la liste enregistrée sur le téléphone
  const [listWeek, setListWeek] = useState<string | null>(null);
  const [offlineSavedAt, setOfflineSavedAt] = useState<string | null>(null);
  // Semaine affichée, lue par le chargement sans en dépendre (un échec ne relance pas le chargement)
  const listWeekRef = useRef<string | null>(null);
  useEffect(() => { listWeekRef.current = listWeek; }, [listWeek]);
  // Coches de la semaine faites sans réseau, pas encore envoyées
  const [queued, setQueued] = useState(0);
  // Coches envoyées sans réponse encore : comme les coches en attente, elles empêchent de ranger
  // (une réponse perdue recréerait la coche après le rangement)
  const [sending, setSending] = useState(0);
  const refreshQueued = useCallback(async () => setQueued(pendingCount(await readPending(), weekStart)), [weekStart]);
  useEffect(() => {
    let active = true;
    const pantry = fetchList<PantryLine>(apiUrl("/api/pantry"))
      .then((data) => { if (active) { setItems(data); setStockError(false); } })
      .catch(() => { if (active) setStockError(true); });
    // Les coches faites hors connexion partent d'abord : la liste rechargée les contient déjà
    const list = flushPendingChecks((path, init) => apiRequest(apiUrl(path), init))
      .then((flushed) => Promise.all([
        fetchList<ShoppingItem>(apiUrl(`/api/shopping-list?startDate=${weekStart}&endDate=${weekEnd}&today=${today}`)),
        fetchList<ShoppingExtra>(apiUrl(`/api/shopping-list/extras?week=${weekStart}`)),
        fetchList<ShoppingCheck>(apiUrl(`/api/shopping-list/checks?week=${weekStart}`)),
        readPending(),
        flushed,
      ]))
      .then(([data, added, saved, pending, flushed]) => {
        if (!active) return;
        // Une coche encore en attente (réseau retombé pendant l'envoi) reste visible
        const shown = applyPending(weekStart, saved, added, pending);
        setShopping(data); setExtras(shown.extras); setChecks(shown.checks);
        setListWeek(weekStart); setOfflineSavedAt(null); setShoppingError(false);
        saveShoppingSnapshot({ week: weekStart, savedAt: new Date().toISOString(), items: data, extras: added, checks: saved });
        if (flushed.sent.length > 0) {
          const n = flushed.sent.length;
          setToast(`${n} coche${n > 1 ? "s" : ""} faite${n > 1 ? "s" : ""} hors connexion enregistrée${n > 1 ? "s" : ""}`);
        }
        if (flushed.rejected.length > 0) {
          const names = flushed.rejected.map((check) => `« ${check.name} »`).join(", ");
          setExtraError(`${names} : coche faite hors connexion non enregistrée, l’article n’est plus sur la liste.`);
        }
      })
      .catch(async () => {
        // Sans réseau : la liste enregistrée sur le téléphone, avec les coches faites depuis
        const [store, pending] = await Promise.all([readShoppingStore(), readPending()]);
        if (!active) return;
        setShoppingError(true);
        const snap = store[weekStart];
        if (!snap) {
          // Aucune liste enregistrée pour cette semaine (nouvelle semaine sans réseau) : jamais la liste
          // d'une autre semaine présentée comme celle-ci, ni des coches envoyées sur la mauvaise semaine
          if (listWeekRef.current !== weekStart) {
            setShopping(null); setExtras([]); setChecks([]); setListWeek(null); setOfflineSavedAt(null);
          }
          return;
        }
        const shown = applyPending(weekStart, snap.checks as ShoppingCheck[], snap.extras as ShoppingExtra[], pending);
        setShopping(snap.items as ShoppingItem[]); setExtras(shown.extras); setChecks(shown.checks);
        setListWeek(weekStart); setOfflineSavedAt(snap.savedAt);
      })
      .finally(() => { if (active) refreshQueued(); });
    Promise.all([pantry, list]).finally(() => { if (active) setRefreshing(false); });
    return () => { active = false; };
  }, [revision, weekStart, weekEnd, today, refreshQueued]);

  const offline = offlineSavedAt !== null;
  // Hors connexion, la liste enregistrée reçoit les coches faites en magasin (elle garde sa date)
  useEffect(() => {
    if (offlineSavedAt === null || shopping === null || listWeek === null) return;
    saveShoppingSnapshot({ week: listWeek, savedAt: offlineSavedAt, items: shopping, extras, checks });
  }, [offlineSavedAt, listWeek, shopping, extras, checks]);

  // Recharge en revenant sur l'onglet (repas mangé, produit scanné…)
  useFocusEffect(reload);

  // Pas d'événement « réseau revenu » sur le téléphone : on réessaie au retour dans l'application,
  // et toutes les 30 s tant que la liste est hors connexion ou que des coches attendent
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => { if (state === "active") reload(); });
    return () => subscription.remove();
  }, [reload]);
  useEffect(() => {
    if (!offline && queued === 0) return;
    const timer = setInterval(reload, 30000);
    return () => clearInterval(timer);
  }, [offline, queued, reload]);

  const term = normalize(search.trim());
  const visible = (items ?? []).filter((item) => !term || normalize(item.name).includes(term));
  const fresh = visible.filter((item) => item.storage === "frais").sort((a, b) => compareExpiry(a.expires_at, b.expires_at));
  // Une ligne de congélateur vidée (tout a été décongelé) n'a plus d'intérêt
  const frozen = visible.filter((item) => item.storage === "congelateur" && Number(item.quantity) > 0).sort((a, b) => compareExpiry(a.expires_at, b.expires_at));
  const inStock = (items ?? []).filter((item) => Number(item.quantity) > 0);
  const priority = (items ?? [])
    .filter((item) => item.storage === "frais" && Number(item.quantity) > 0)
    .map((item) => ({ item, state: freshness(item.expires_at, today, item.date_type) }))
    .filter(({ state }) => state.expired || state.tone === "warning")
    .sort((a, b) => compareExpiry(a.item.expires_at, b.item.expires_at));
  const groups = groupBy(fresh, (item) => item.category || "Autres");
  const shoppingGroups = groupBy(shopping ?? [], (item) => item.category || "Autres");
  const toBuyExtras = extras.filter((extra) => !extra.checked);
  // Articles cochés pas encore rangés au garde-manger
  const toPutAway = putAwayCandidates(shopping ?? [], checks, extras);
  const toBuyCount = (shopping ?? []).filter((line) => !isItemChecked(line, checks)).length + toBuyExtras.length;

  /**
   * Envoie une coche. Sans réseau (ou serveur en panne), elle est gardée sur le téléphone et partira
   * au retour de la connexion ; elle n'est annulée que si le serveur la refuse.
   */
  const sendCheck = async (input: PendingCheckInput, path: string, init: RequestInit): Promise<boolean> => {
    if (offline) {
      await queueCheck(input);
      await refreshQueued();
      return true;
    }
    let status: number | null;
    setSending((n) => n + 1);
    try {
      status = (await apiRequest(apiUrl(path), init)).status;
    } catch {
      status = null;
    } finally {
      setSending((n) => n - 1);
    }
    if (status !== null && status >= 200 && status < 300) {
      await dropPending(input);
      await refreshQueued();
      return true;
    }
    if (!shouldRetry(status)) return false;
    await queueCheck(input);
    await refreshQueued();
    setToast(`Pas de réseau : « ${input.name} » est ${input.checked ? "coché" : "décoché"} sur le téléphone`);
    return true;
  };

  // Coche enregistrée tout de suite à l'écran, annulée si le serveur refuse
  const toggleLine = async (line: ShoppingItem) => {
    setExtraError("");
    Haptics.selectionAsync().catch(() => undefined);
    const wasChecked = isItemChecked(line, checks);
    const others = (current: ShoppingCheck[]) => current.filter((check) => check.ingredient_id !== line.id || check.unit !== line.unit);
    const previous = checks.find((check) => check.ingredient_id === line.id && check.unit === line.unit);
    setChecks((current) => (wasChecked ? others(current) : [...others(current), { ingredient_id: line.id, unit: line.unit, quantity: line.to_buy }]));
    const body = { week: weekStart, ingredient_id: line.id, unit: line.unit, quantity: line.to_buy, checked: !wasChecked };
    const kept = await sendCheck({ kind: "item", ...body, name: line.name }, "/api/shopping-list/checks", { method: "PUT", body: JSON.stringify(body) });
    if (!kept) {
      setChecks((current) => (previous ? [...others(current), previous] : others(current)));
      setExtraError(`« ${line.name} » n’a pas pu être ${wasChecked ? "décoché" : "coché"}. Réessayez.`);
    }
  };

  const extraAdded = (extra: ShoppingExtra) => {
    setExtraError("");
    setExtras((current) => current.some((other) => other.id === extra.id)
      ? current.map((other) => (other.id === extra.id ? extra : other))
      : [...current, extra]);
  };
  const toggleExtra = async (extra: ShoppingExtra) => {
    setExtraError("");
    Haptics.selectionAsync().catch(() => undefined);
    const flip = (checked: boolean) => setExtras((current) => current.map((other) => (other.id === extra.id ? { ...other, checked } : other)));
    flip(!extra.checked);
    const kept = await sendCheck(
      { kind: "extra", week: weekStart, id: extra.id, name: extra.name, checked: !extra.checked },
      `/api/shopping-list/extras/${extra.id}`,
      { method: "PATCH", body: JSON.stringify({ checked: !extra.checked }) },
    );
    if (!kept) {
      flip(extra.checked);
      setExtraError(`« ${extra.name} » n’a pas pu être ${extra.checked ? "décoché" : "coché"}. Réessayez.`);
    }
  };
  const removeExtra = async (extra: ShoppingExtra) => {
    setExtraError("");
    try {
      const res = await apiRequest(apiUrl(`/api/shopping-list/extras/${extra.id}`), { method: "DELETE" });
      if (!res.ok && res.status !== 404) throw new Error();
      setExtras((current) => current.filter((other) => other.id !== extra.id));
    } catch {
      setExtraError(`« ${extra.name} » n’a pas pu être retiré. Réessayez.`);
    }
  };

  const segment = (value: Tab, label: string, wide: boolean) => {
    const on = tab === value;
    return (
      <Pressable
        onPress={() => pickTab(value)}
        accessibilityRole="tab"
        accessibilityState={{ selected: on }}
        aria-selected={on}
        style={[s.segment, wide ? { flex: 1 } : { paddingHorizontal: 20 }, on && s.segmentOn]}
      >
        <Text numberOfLines={1} style={[s.segmentText, on && s.segmentTextOn]}>{label}</Text>
      </Pressable>
    );
  };

  return (
    <SafeAreaView style={s.container} edges={["top"]}>
      <ScrollView
        contentContainerStyle={s.content}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); reload(); }} tintColor={colors.primary[500]} />}
      >
        <View style={s.header}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={s.title} accessibilityRole="header">Garde-manger</Text>
            <Text style={s.subtitle}>{items === null ? (stockError ? "Stock indisponible" : "…") : `${inStock.length} aliment${inStock.length > 1 ? "s" : ""} en stock`}</Text>
          </View>
          <Pressable onPress={() => router.push("/gaspillage")} accessibilityLabel="Gaspillage" accessibilityRole="link" style={({ pressed }) => [s.add, { backgroundColor: colors.white }, pressed && { transform: [{ scale: 0.95 }] }]}>
            <Ionicons name="leaf-outline" size={20} color={colors.primary[500]} />
          </Pressable>
          <Pressable onPress={() => setAdding(true)} accessibilityLabel="Ajouter un aliment" accessibilityRole="button" style={({ pressed }) => [s.add, pressed && { transform: [{ scale: 0.95 }] }]}>
            <Ionicons name="add" size={22} color={colors.white} />
          </Pressable>
        </View>

        <View style={s.segments} accessibilityRole="tablist" accessibilityLabel="Affichage">
          {segment("stock", "En stock", false)}
          {segment("courses", `À acheter cette semaine${shopping ? ` · ${toBuyCount}` : ""}`, true)}
        </View>

        {tab === "stock" && stockError && items !== null && <RefreshError label="Stock impossible à actualiser" onRetry={reload} />}
        {tab === "courses" && shoppingError && shopping !== null && !offline && <RefreshError label="Liste de courses impossible à actualiser" onRetry={reload} />}

        {tab === "stock" ? (
          <>
            <View style={s.search}>
              <Ionicons name="search" size={18} color={colors.muted} />
              <TextInput
                accessibilityLabel="Rechercher dans le garde-manger"
                value={search}
                onChangeText={setSearch}
                placeholder="Rechercher un aliment"
                placeholderTextColor={colors.muted}
                style={s.searchInput}
                returnKeyType="search"
                clearButtonMode="while-editing"
              />
            </View>

            {!term && priority.length > 0 && (
              <View style={s.priority}>
                <Text style={s.priorityTitle} accessibilityRole="header">À consommer en priorité</Text>
                {priority.map(({ item, state }, index) => {
                  const action = priorityAction(state, item.date_type);
                  return (
                    <View key={item.id} style={[{ gap: 8 }, index > 0 && s.priorityBorder]}>
                      <View style={s.priorityRow}>
                        <Text style={s.priorityName}>{item.name} · {quantityText(item.quantity, item.unit)}</Text>
                        <Text style={[s.priorityState, { color: state.tone === "danger" ? colors.red[700] : state.tone === "ok" ? colors.primary[700] : colors.accent[700] }]}>
                          {state.label}
                        </Text>
                      </View>
                      <Pressable
                        onPress={() => (action.recipe ? router.push({ pathname: "/suggestions-recettes", params: { aliment: String(item.ingredient_id) } }) : open(item))}
                        accessibilityRole={action.recipe ? "link" : "button"}
                        style={s.priorityAction}
                      >
                        <Text style={s.priorityActionText}>{action.label}</Text>
                      </Pressable>
                    </View>
                  );
                })}
              </View>
            )}

            {items === null && stockError ? (
              <LoadError title="Garde-manger impossible à charger" onRetry={reload} />
            ) : items === null ? (
              <View style={{ gap: 8 }} accessibilityLabel="Chargement">
                {[0, 1, 2].map((i) => <View key={i} style={s.skeleton} />)}
              </View>
            ) : visible.length === 0 ? (
              <View style={s.empty}>
                <Text style={s.emptyTitle}>{term ? "Aucun aliment ne correspond." : "Votre garde-manger est vide."}</Text>
                {!term && <Text style={[s.subtitle, { textAlign: "center" }]}>Ajoutez un aliment avec le bouton + ou scannez un produit.</Text>}
              </View>
            ) : (
              <>
                {Object.entries(groups).map(([category, lines]) => (
                  <View key={category} style={s.group}>
                    <Text style={s.groupTitle} accessibilityRole="header">{category}</Text>
                    <View style={s.list}>
                      {lines.map((item, index) => <PantryRow key={item.id} item={item} today={today} first={index === 0} onOpen={() => open(item)} />)}
                    </View>
                  </View>
                ))}
                {frozen.length > 0 && (
                  <View style={s.group}>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 4 }}>
                      <Ionicons name="snow-outline" size={14} color={colors.muted} />
                      <Text style={[s.groupTitle, { paddingHorizontal: 0 }]} accessibilityRole="header">Congélateur</Text>
                    </View>
                    <View style={s.list}>
                      {frozen.map((item, index) => <PantryRow key={item.id} item={item} today={today} first={index === 0} onOpen={() => open(item)} />)}
                    </View>
                  </View>
                )}
              </>
            )}
          </>
        ) : (
          <>
            <Text style={[s.subtitle, { paddingHorizontal: 4 }]}>
              Pour les repas encore à manger cette semaine, une fois le garde-manger (frais et congelé) déduit, et les articles que vous ajoutez.
            </Text>
            {offline && offlineSavedAt ? (
              <View style={s.offline} accessibilityRole="alert">
                <Ionicons name="cloud-offline-outline" size={20} color={colors.accent[800]} />
                <View style={{ flex: 1, gap: 8 }}>
                  <Text style={s.offlineText}>
                    <Text style={{ fontFamily: fonts.semibold }}>Hors connexion. </Text>
                    Liste enregistrée le {format(new Date(offlineSavedAt), "EEEE d MMMM 'à' HH:mm", { locale: fr })}. Vos coches sont gardées sur le téléphone et enregistrées au retour de la connexion{queued > 0 ? ` (${queued} en attente)` : ""}. Les ajouts reviendront avec la connexion.
                  </Text>
                  <Pressable onPress={reload} accessibilityRole="button" style={[s.refreshErrorButton, { alignSelf: "flex-start" }]}>
                    <Text style={s.priorityActionText}>Réessayer</Text>
                  </Pressable>
                </View>
              </View>
            ) : queued > 0 ? (
              <View style={s.refreshError} accessibilityRole="alert">
                <Text style={s.refreshErrorText}>{queued} coche{queued > 1 ? "s" : ""} en attente d’envoi{toPutAway.length > 0 ? " : envoyez-les avant de ranger vos courses" : ""}</Text>
                <Pressable onPress={reload} accessibilityRole="button" style={s.refreshErrorButton}>
                  <Text style={s.priorityActionText}>Envoyer</Text>
                </Pressable>
              </View>
            ) : null}
            {shopping !== null && !offline && (
              <Pressable onPress={() => setAddingExtra(true)} accessibilityRole="button" style={s.addExtra}>
                <Ionicons name="add" size={20} color={colors.primary[700]} />
                <Text style={s.addExtraText}>Ajouter un article</Text>
              </Pressable>
            )}
            {toPutAway.length > 0 && !offline && queued === 0 && sending === 0 ? (
              <Pressable onPress={() => setPuttingAway(true)} accessibilityRole="button" style={s.putAway}>
                <Ionicons name="bag-check-outline" size={22} color={colors.primary[700]} />
                <View style={{ flex: 1 }}>
                  <Text style={s.putAwayTitle}>Ranger mes courses</Text>
                  <Text style={s.putAwayMeta}>{toPutAway.length} article{toPutAway.length > 1 ? "s" : ""} coché{toPutAway.length > 1 ? "s" : ""} à mettre au garde-manger</Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.muted} />
              </Pressable>
            ) : null}
            {extraError ? <Text accessibilityRole="alert" style={s.extraError}>{extraError}</Text> : null}
            {shopping === null && shoppingError ? (
              <LoadError title="Liste de courses impossible à charger" onRetry={reload} />
            ) : shopping === null ? (
              <View style={[s.skeleton, { height: 128 }]} accessibilityLabel="Chargement" />
            ) : shopping.length === 0 && extras.length === 0 ? (
              <View style={s.empty}><Text style={s.emptyTitle}>Rien à acheter cette semaine.</Text></View>
            ) : (
              <>
              {extras.length > 0 && (
                <View style={s.group}>
                  <Text style={s.groupTitle} accessibilityRole="header">Ajoutés par vous</Text>
                  <View style={s.list}>
                    {extras.map((extra, index) => {
                      const quantity = extraQuantityLabel(extra);
                      return (
                        <View key={extra.id} style={[s.extraRow, index > 0 && s.rowBorder]}>
                          <Pressable
                            onPress={() => toggleExtra(extra)}
                            disabled={extra.stored}
                            accessibilityRole="checkbox"
                            accessibilityState={{ checked: extra.checked }}
                            aria-checked={extra.checked}
                            accessibilityLabel={extra.name}
                            style={s.extraCheck}
                          >
                            <View style={[s.checkbox, extra.checked && s.checkboxOn]}>
                              {extra.checked ? <Ionicons name="checkmark" size={14} color={colors.white} /> : null}
                            </View>
                            <View style={{ flex: 1, gap: 2 }}>
                              <Text style={[s.rowName, extra.checked && s.struck]}>{extra.name}</Text>
                              {extra.stored ? <Text style={[s.rowMeta, { color: colors.primary[700] }]}>Rangé au garde-manger</Text> : null}
                            </View>
                          </Pressable>
                          {!offline && <>
                          <Pressable
                            onPress={() => setEditingExtra(extra)}
                            accessibilityRole="button"
                            accessibilityLabel={quantity ? `Modifier la quantité de ${extra.name} : ${quantity}` : `Ajouter une quantité à ${extra.name}`}
                            style={[s.extraQuantity, quantity ? s.extraQuantitySet : null]}
                          >
                            <Text style={quantity ? s.extraQuantityText : s.extraQuantityHint}>{quantity || "Quantité"}</Text>
                            <Ionicons name="pencil" size={12} color={quantity ? colors.ink : colors.muted} />
                          </Pressable>
                          <Pressable onPress={() => removeExtra(extra)} accessibilityRole="button" accessibilityLabel={`Retirer ${extra.name}`} hitSlop={6} style={s.extraRemove}>
                            <Ionicons name="close" size={18} color={colors.muted} />
                          </Pressable>
                          </>}
                        </View>
                      );
                    })}
                  </View>
                </View>
              )}
              {Object.entries(shoppingGroups).map(([category, lines]) => (
                <View key={category} style={s.group}>
                  <Text style={s.groupTitle} accessibilityRole="header">{category}</Text>
                  <View style={s.list}>
                    {lines.map((line, index) => {
                      const checked = isItemChecked(line, checks);
                      return (
                        <Pressable
                          key={`${line.id}-${line.unit}`}
                          onPress={() => toggleLine(line)}
                          accessibilityRole="checkbox"
                          accessibilityState={{ checked }}
                          aria-checked={checked}
                          accessibilityLabel={`${line.name}, ${quantityText(line.to_buy, line.unit)}`}
                          style={[s.row, index > 0 && s.rowBorder]}
                        >
                          <View style={[s.checkbox, checked && s.checkboxOn]}>
                            {checked ? <Ionicons name="checkmark" size={14} color={colors.white} /> : null}
                          </View>
                          <View style={{ flex: 1, gap: 2 }}>
                            <Text style={[s.rowName, checked && s.struck]}>{line.name}</Text>
                            {line.to_check && !checked ? <Text style={[s.rowMeta, s.rowMetaStrong, { color: colors.accent[700] }]}>Date dépassée au garde-manger · à vérifier</Text> : null}
                          </View>
                          <Text style={[s.rowAmount, checked && s.struck]}>{quantityText(line.to_buy, line.unit)}</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              ))}
              </>
            )}
            <Pressable onPress={() => router.push("/pense-bete")} accessibilityRole="button" style={s.memo}>
              <Ionicons name="clipboard-outline" size={18} color={colors.white} />
              <Text style={s.memoText}>Ouvrir le pense-bête</Text>
            </Pressable>
          </>
        )}
      </ScrollView>

      <PantryItemSheet item={selected} today={today} onClose={() => setSelectedId(null)} onChanged={changed} />
      <AddPantrySheet open={adding} today={today} onClose={() => setAdding(false)} onAdded={changed} />
      <AddShoppingExtraSheet open={addingExtra} week={weekStart} onClose={() => setAddingExtra(false)} onAdded={extraAdded} onUnsure={reload} />
      <PutAwaySheet open={puttingAway} week={weekStart} today={today} candidates={toPutAway} onClose={() => setPuttingAway(false)}
        onDone={async (message, refs) => {
          setPuttingAway(false);
          setToast(message);
          // Coches de ces articles encore gardées sur le téléphone : obsolètes, le rangement a effacé la coche
          await dropPutAway(weekStart, refs);
          await refreshQueued();
          reload();
        }} />
      <EditShoppingExtraSheet extra={editingExtra} onClose={() => setEditingExtra(null)} onSaved={extraAdded} />
      <Toast message={toast} onDismiss={dismissToast} />
    </SafeAreaView>
  );
}

function PantryRow({ item, today, first, onOpen }: { item: PantryLine; today: string; first: boolean; onOpen: () => void }) {
  const state = freshness(item.expires_at, today, item.date_type);
  const empty = Number(item.quantity) <= 0;
  const subtitle = empty
    ? "Épuisé"
    : state.label || (item.expires_at ? "" : item.storage === "congelateur" ? "Sans date" : "Ajouter une date");
  const tone = empty ? s.rowMeta
    : state.tone === "danger" ? [s.rowMeta, s.rowMetaStrong, { color: colors.red[700] }]
    : state.tone === "warning" ? [s.rowMeta, s.rowMetaStrong, { color: colors.accent[700] }]
    : s.rowMeta;
  return (
    <Pressable
      onPress={onOpen}
      accessibilityRole="button"
      accessibilityLabel={`${item.name}, ${quantityText(item.quantity, item.unit)}${subtitle ? `, ${subtitle}` : ""}`}
      style={({ pressed }) => [s.row, { minHeight: 64 }, !first && s.rowBorder, pressed && { backgroundColor: colors.warm[50] }, empty && { opacity: 0.6 }]}
    >
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={s.rowName} numberOfLines={1}>{item.name}</Text>
        {subtitle ? <Text style={tone}>{subtitle}</Text> : null}
      </View>
      <Text style={s.rowAmount}>{quantityText(item.quantity, item.unit)}</Text>
    </Pressable>
  );
}

/** Liste renvoyée par l'API ; une erreur serveur ou une réponse inattendue est une erreur, pas une liste vide. */
async function fetchList<T>(url: string): Promise<T[]> {
  const res = await apiRequest(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  if (!Array.isArray(data)) throw new Error("Réponse inattendue");
  return data as T[];
}

/** Dernier état affiché gardé, actualisation impossible. */
function RefreshError({ label, onRetry }: { label: string; onRetry: () => void }) {
  return (
    <View style={s.refreshError} accessibilityRole="alert">
      <Text style={s.refreshErrorText}>{label}</Text>
      <Pressable onPress={onRetry} accessibilityRole="button" style={s.refreshErrorButton}>
        <Text style={s.priorityActionText}>Réessayer</Text>
      </Pressable>
    </View>
  );
}

/** Rien encore affiché et chargement impossible. */
function LoadError({ title, onRetry }: { title: string; onRetry: () => void }) {
  return (
    <View style={[s.empty, { gap: 12 }]} accessibilityRole="alert">
      <Text style={s.emptyTitle}>{title}</Text>
      <Pressable onPress={onRetry} accessibilityRole="button" style={s.retry}>
        <Text style={s.retryText}>Réessayer</Text>
      </Pressable>
    </View>
  );
}

const s = StyleSheet.create({
  offline: { flexDirection: "row", alignItems: "flex-start", gap: 10, borderRadius: 20, backgroundColor: colors.accent[100], padding: 14 },
  offlineText: { fontFamily: fonts.regular, fontSize: 13, lineHeight: 19, color: colors.accent[800] },
  refreshError: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, borderRadius: 16, backgroundColor: colors.accent[100], paddingLeft: 16, paddingRight: 8, paddingVertical: 8 },
  refreshErrorText: { flex: 1, fontFamily: fonts.medium, fontSize: 13, color: colors.accent[800] },
  refreshErrorButton: { height: 36, borderRadius: 999, backgroundColor: colors.white, paddingHorizontal: 14, justifyContent: "center" },
  retry: { height: 40, borderRadius: 999, backgroundColor: colors.primary[500], paddingHorizontal: 20, justifyContent: "center" },
  retryText: { fontFamily: fonts.semibold, fontSize: 14, color: colors.white },
  container: { flex: 1, backgroundColor: colors.warm[50] },
  content: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: TAB_BAR_SPACE, gap: 18 },
  header: { flexDirection: "row", alignItems: "flex-end", gap: 12 },
  title: { fontFamily: fonts.display, fontSize: 30, color: colors.ink, letterSpacing: -0.5 },
  subtitle: { fontFamily: fonts.regular, fontSize: 13, color: colors.muted, lineHeight: 19 },
  add: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.primary[500], alignItems: "center", justifyContent: "center" },
  segments: { flexDirection: "row", gap: 4, borderRadius: 999, backgroundColor: colors.warm[200], padding: 4 },
  segment: { height: 40, borderRadius: 999, alignItems: "center", justifyContent: "center", paddingHorizontal: 12 },
  segmentOn: { backgroundColor: colors.white, shadowColor: colors.ink, shadowOpacity: 0.08, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 2 },
  segmentText: { fontFamily: fonts.medium, fontSize: 14, color: colors.muted },
  segmentTextOn: { fontFamily: fonts.semibold, color: colors.ink },
  search: { height: 48, borderRadius: 999, backgroundColor: colors.white, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16 },
  searchInput: { flex: 1, fontFamily: fonts.regular, fontSize: 16, color: colors.ink, paddingVertical: 0 },
  priority: { backgroundColor: colors.accent[100], borderRadius: 24, padding: 16, gap: 10 },
  priorityTitle: { fontFamily: fonts.semibold, fontSize: 15, color: colors.accent[800] },
  priorityBorder: { borderTopWidth: 1, borderTopColor: colors.accent[200], paddingTop: 10 },
  priorityRow: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: 12 },
  priorityName: { flex: 1, fontFamily: fonts.regular, fontSize: 14, color: colors.ink },
  priorityState: { fontFamily: fonts.semibold, fontSize: 14 },
  priorityAction: { alignSelf: "flex-start", height: 36, borderRadius: 999, backgroundColor: colors.white, paddingHorizontal: 14, justifyContent: "center" },
  priorityActionText: { fontFamily: fonts.semibold, fontSize: 13, color: colors.accent[800] },
  skeleton: { height: 64, borderRadius: 20, backgroundColor: colors.white, opacity: 0.7 },
  empty: { backgroundColor: colors.white, borderRadius: 24, padding: 24, alignItems: "center", gap: 4 },
  emptyTitle: { fontFamily: fonts.semibold, fontSize: 15, color: colors.ink, textAlign: "center" },
  group: { gap: 8 },
  groupTitle: { fontFamily: fonts.semibold, fontSize: 13, color: colors.muted, paddingHorizontal: 4 },
  list: { backgroundColor: colors.white, borderRadius: 20, overflow: "hidden" },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 14 },
  rowBorder: { borderTopWidth: 1, borderTopColor: colors.warm[100] },
  rowName: { fontFamily: fonts.semibold, fontSize: 15, color: colors.ink },
  rowMeta: { fontFamily: fonts.regular, fontSize: 12, color: colors.muted },
  rowMetaStrong: { fontFamily: fonts.semibold },
  rowAmount: { fontFamily: fonts.semibold, fontSize: 15, color: colors.ink, ...numeric },
  addExtra: { minHeight: 48, borderRadius: 999, backgroundColor: colors.primary[100], flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, paddingHorizontal: 16 },
  addExtraText: { fontFamily: fonts.semibold, fontSize: 15, color: colors.primary[700] },
  extraError: { borderRadius: 16, backgroundColor: colors.red[50], paddingHorizontal: 14, paddingVertical: 10, fontFamily: fonts.medium, fontSize: 13, color: colors.red[700], overflow: "hidden" },
  putAway: { flexDirection: "row", alignItems: "center", gap: 12, borderRadius: 20, backgroundColor: colors.primary[100], paddingHorizontal: 16, paddingVertical: 14 },
  putAwayTitle: { fontFamily: fonts.semibold, fontSize: 15, color: colors.ink },
  putAwayMeta: { fontFamily: fonts.regular, fontSize: 13, color: colors.muted },
  extraRow: { flexDirection: "row", alignItems: "center" },
  extraCheck: { flex: 1, flexDirection: "row", alignItems: "center", gap: 12, paddingLeft: 16, paddingVertical: 12, minHeight: 56 },
  extraQuantity: { height: 36, borderRadius: 999, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 12 },
  extraQuantitySet: { backgroundColor: colors.warm[100] },
  extraQuantityText: { fontFamily: fonts.semibold, fontSize: 14, color: colors.ink, ...numeric },
  extraQuantityHint: { fontFamily: fonts.medium, fontSize: 13, color: colors.muted },
  extraRemove: { width: 44, height: 44, alignItems: "center", justifyContent: "center", marginRight: 4 },
  checkbox: { width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: colors.warm[400], alignItems: "center", justifyContent: "center" },
  checkboxOn: { backgroundColor: colors.primary[500], borderColor: colors.primary[500] },
  struck: { textDecorationLine: "line-through", color: colors.muted },
  memo: { height: 48, borderRadius: 999, backgroundColor: colors.ink, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  memoText: { fontFamily: fonts.semibold, fontSize: 15, color: colors.white },
});
