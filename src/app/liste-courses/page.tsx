"use client";

import { useKitchenRevision } from "@/lib/use-kitchen-sync";

import { Suspense, useState, useEffect } from "react";
import { PurchaseLinks } from "@/components/shopping/PurchaseLinks";
import { useSearchParams } from "next/navigation";
import {
  ShoppingCart, Check, ChevronLeft, ChevronRight, CloudOff, PackageCheck, Pencil, Plus, X,
} from "lucide-react";
import { isMatch, format, addDays, startOfWeek, addWeeks, subWeeks, parseISO } from "date-fns";
import { fr } from "date-fns/locale";
import { apiUrl } from "@/lib/api";
import { useToday } from "@/lib/use-today";
import { quantityText } from "@/lib/units";
import { extraQuantityLabel, type ShoppingExtra } from "@/lib/shopping-extras";
import { isItemChecked, type ShoppingCheck } from "@/lib/shopping-checks";
import { shoppingView } from "@/lib/shopping-view";
import { Recurring } from "@/components/shopping/Recurring";
import { AddShoppingExtraSheet } from "@/components/shopping/AddShoppingExtraSheet";
import { EditShoppingExtraSheet } from "@/components/shopping/EditShoppingExtraSheet";
import { euros } from "@/lib/receipt-budget";
import { purchase } from "@/lib/purchase";
import { PackChoice } from "@/components/shopping/PackChoice";
import { PutAwaySheet } from "@/components/shopping/PutAwaySheet";
import { putAwayCandidates } from "@/lib/put-away";
import { clearOfflineShopping, scopeShopping, keepPageOffline, latestSnapshot, readShoppingStore, saveShoppingSnapshot, type ShoppingSnapshot } from "@/lib/offline-shopping";
import {
  applyPending, dropPending, dropPutAway, flushPendingChecks, pendingCount, queueCheck, readPending, shouldRetry, type PendingCheckInput,
} from "@/lib/offline-checks";

type Snapshot = ShoppingSnapshot<ShoppingItem, ShoppingExtra, ShoppingCheck>;

interface ShoppingItem {
  id: number;
  name: string;
  category: string;
  unit: string;
  total_needed: number;
  in_pantry: number;
  to_buy: number;
  pack_size?: number;
  unit_price?: number;
  /** Une date dépassée de type inconnu au garde-manger : le stock n'est pas compté */
  to_check?: boolean;
}

export default function ListeCoursesPage() {
  return <Suspense fallback={<p>Chargement des courses…</p>}><Courses /></Suspense>;
}

function Courses() {
  const requested = useSearchParams().get("semaine");
  const valid = requested && /^\d{4}-\d{2}-\d{2}$/.test(requested) && isMatch(requested, "yyyy-MM-dd");
  return <WeeklyList key={requested} initialDay={valid ? requested : null} />;
}

function WeeklyList({ initialDay }: { initialDay: string | null }) {
  const today = useToday();
  const [currentWeek, setCurrentWeek] = useState(() => startOfWeek(initialDay ? parseISO(initialDay) : new Date(), { weekStartsOn: 1 }));
  // Liste rattachée à la semaine qu'elle concerne : « chargement » tant que la semaine affichée n'est pas reçue.
  // Une erreur n'est jamais une liste vide : « Rien à acheter » est réservé à une réponse réussie.
  // extras : articles ajoutés à la main pour cette semaine (enregistrés, coches comprises)
  // checks : coches enregistrées des ingrédients calculés de la semaine
  // offline : liste enregistrée sur l'appareil, lue quand le chargement échoue (hors connexion en magasin)
  const [list, setList] = useState<{ week: string; items: ShoppingItem[] | null; extras: ShoppingExtra[]; checks: ShoppingCheck[]; offline?: { here: Snapshot | null; latest: Snapshot | null } } | null>(null);
  const [remainingOnly, setRemainingOnly] = useState(false);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<ShoppingExtra | null>(null);
  const [extraError, setExtraError] = useState("");
  const [puttingAway, setPuttingAway] = useState(false);
  const [notice, setNotice] = useState("");
  const [attempt, setAttempt] = useState(0);
  // Coches de la semaine affichée faites sans réseau, pas encore envoyées
  const [queued, setQueued] = useState(0);
  // Coches envoyées dont la réponse n'est pas encore arrivée : comme les coches en attente, elles
  // empêchent de ranger (une réponse perdue recréerait la coche après le rangement)
  const [sending, setSending] = useState(0);

  const week = format(currentWeek, "yyyy-MM-dd");
  const loading = list?.week !== week;
  const loadFailed = !loading && list!.items === null;
  // Hors connexion : la liste enregistrée de cette semaine, en lecture seule
  const saved = loadFailed ? list!.offline?.here ?? null : null;
  const otherSaved = loadFailed && !saved ? list!.offline?.latest ?? null : null;
  const readOnly = saved !== null;
  const failed = loadFailed && !readOnly;
  const items = saved ? saved.items : loading || failed ? [] : list!.items!;
  const extras = saved ? saved.extras : loading || failed ? [] : list!.extras;
  const checks = saved ? saved.checks : loading || failed ? [] : list!.checks;
  // Articles cochés pas encore rangés au garde-manger
  const toPutAway = putAwayCandidates(items, checks, extras);

  const refreshQueued = () => setQueued(pendingCount(readPending(), week));

  const live = useKitchenRevision("stock meals recipes shopping", sending > 0 || puttingAway);
  useEffect(() => {
    let active = true;
    const end = format(addDays(new Date(`${week}T00:00:00`), 6), "yyyy-MM-dd");
    const fetchArray = async <T,>(url: string) => {
      const res = await fetch(apiUrl(url));
      const data = await res.json().catch(() => null);
      if (!res.ok || !Array.isArray(data)) throw new Error("Liste indisponible");
      return data as T[];
    };
    // Les coches faites hors connexion partent d'abord : la liste rechargée les contient déjà
    fetch(apiUrl("/api/auth/me"), { cache: "no-store" })
      .then(async response => {
        if (!response.ok) throw new Error("Session indisponible");
        const account = await response.json();
        if (!account?.household_id) {
          clearOfflineShopping();
          throw new Error("Session terminée");
        }
        if (!active) throw new Error("Chargement annulé");
        scopeShopping(account.id, account.household_id);
        return flushPendingChecks((path, init) => fetch(apiUrl(path), init));
      })
      .then((flushed) => Promise.all([
        fetchArray<ShoppingItem>(`/api/shopping-list?startDate=${week}&endDate=${end}&today=${today}`),
        fetchArray<ShoppingExtra>(`/api/shopping-list/extras?week=${week}`),
        fetchArray<ShoppingCheck>(`/api/shopping-list/checks?week=${week}`),
        flushed,
      ]))
      .then(([data, added, saved, flushed]) => {
        if (!active) return;
        // Une coche encore en attente (réseau retombé pendant l'envoi) reste visible
        const shown = applyPending(week, saved, added, readPending());
        setList({ week, items: data, extras: shown.extras, checks: shown.checks });
        if (flushed.sent.length > 0) {
          const n = flushed.sent.length;
          setNotice(`${n} coche${n > 1 ? "s" : ""} faite${n > 1 ? "s" : ""} hors connexion enregistrée${n > 1 ? "s" : ""}.`);
        }
        if (flushed.rejected.length > 0) {
          const names = flushed.rejected.map((check) => `« ${check.name} »`).join(", ");
          setExtraError(`${names} : coche faite hors connexion non enregistrée, l’article n’est plus sur la liste.`);
        }
      })
      .catch(() => {
        if (!active) return;
        const store = readShoppingStore();
        const pending = readPending();
        const withLocal = (snap: Snapshot | null): Snapshot | null => (snap ? { ...snap, ...applyPending(snap.week, snap.checks, snap.extras, pending) } : null);
        setList({ week, items: null, extras: [], checks: [], offline: { here: withLocal((store[week] as Snapshot | undefined) ?? null), latest: latestSnapshot(store) as Snapshot | null } });
      })
      .finally(() => { if (active) setQueued(pendingCount(readPending(), week)); });
    return () => { active = false; };
  }, [week, today, attempt, live]);

  // Chaque liste chargée (coches comprises) est gardée sur l'appareil pour la consulter hors connexion.
  // Hors connexion, la liste enregistrée garde sa date et reçoit les coches faites en magasin.
  useEffect(() => {
    if (!list) return;
    if (list.items !== null) {
      saveShoppingSnapshot({ week: list.week, savedAt: new Date().toISOString(), items: list.items, extras: list.extras, checks: list.checks });
    } else if (list.offline?.here) {
      saveShoppingSnapshot(list.offline.here);
    }
  }, [list]);

  // La page elle-même est gardée par le service worker, une fois la liste chargée
  const listLoaded = !!list && list.items !== null;
  useEffect(() => {
    if (listLoaded) keepPageOffline("/liste-courses");
  }, [listLoaded]);

  // Retour du réseau : les coches en attente partent, puis la liste à jour remplace la liste enregistrée
  useEffect(() => {
    if (!readOnly && !failed && queued === 0) return;
    const reload = () => setAttempt((n) => n + 1);
    window.addEventListener("online", reload);
    return () => window.removeEventListener("online", reload);
  }, [readOnly, failed, queued]);

  /** Change les coches et articles ajoutés affichés : la liste chargée, ou hors connexion la liste enregistrée */
  const updateView = (change: (view: { checks: ShoppingCheck[]; extras: ShoppingExtra[] }) => { checks: ShoppingCheck[]; extras: ShoppingExtra[] }) => {
    setList((prev) => {
      if (!prev || prev.week !== week) return prev;
      if (prev.items) return { ...prev, ...change({ checks: prev.checks, extras: prev.extras }) };
      const here = prev.offline?.here;
      return here ? { ...prev, offline: { ...prev.offline!, here: { ...here, ...change({ checks: here.checks, extras: here.extras }) } } } : prev;
    });
  };

  /** Remplace (ou retire, avec null) un article ajouté de la semaine affichée */
  const updateExtras = (change: (current: ShoppingExtra[]) => ShoppingExtra[]) => {
    updateView((view) => ({ ...view, extras: change(view.extras) }));
  };

  /**
   * Envoie une coche. Sans réseau (ou serveur en panne), elle est gardée sur l'appareil et partira
   * au retour de la connexion ; elle n'est annulée que si le serveur la refuse.
   */
  const sendCheck = async (input: PendingCheckInput, path: string, init: RequestInit): Promise<boolean> => {
    if (readOnly) {
      queueCheck(input);
      refreshQueued();
      return true;
    }
    let status: number | null = null;
    setSending((n) => n + 1);
    try {
      status = (await fetch(apiUrl(path), init)).status;
    } catch {
      status = null;
    } finally {
      setSending((n) => n - 1);
    }
    if (status !== null && status >= 200 && status < 300) {
      dropPending(input);
      refreshQueued();
      return true;
    }
    if (!shouldRetry(status)) return false;
    queueCheck(input);
    refreshQueued();
    setNotice(`Pas de réseau : « ${input.name} » est ${input.checked ? "coché" : "décoché"} sur l’appareil et sera enregistré au retour de la connexion.`);
    return true;
  };

  const added = (extra: ShoppingExtra) => {
    setExtraError("");
    updateExtras((current) => current.some((other) => other.id === extra.id)
      ? current.map((other) => (other.id === extra.id ? extra : other))
      : [...current, extra]);
  };

  const toggleExtra = async (extra: ShoppingExtra) => {
    setExtraError("");
    setNotice("");
    updateExtras((current) => current.map((other) => (other.id === extra.id ? { ...other, checked: !extra.checked } : other)));
    const kept = await sendCheck(
      { kind: "extra", week, id: extra.id, name: extra.name, checked: !extra.checked },
      `/api/shopping-list/extras/${extra.id}`,
      { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ checked: !extra.checked }) },
    );
    if (!kept) {
      updateExtras((current) => current.map((other) => (other.id === extra.id ? { ...other, checked: extra.checked } : other)));
      setExtraError(`« ${extra.name} » n’a pas pu être ${extra.checked ? "décoché" : "coché"}. Réessayez.`);
    }
  };

  const removeExtra = async (extra: ShoppingExtra) => {
    setExtraError("");
    try {
      const res = await fetch(apiUrl(`/api/shopping-list/extras/${extra.id}`), { method: "DELETE" });
      if (!res.ok && res.status !== 404) throw new Error();
      updateExtras((current) => current.filter((other) => other.id !== extra.id));
    } catch {
      setExtraError(`« ${extra.name} » n’a pas pu être retiré. Réessayez.`);
    }
  };

  const retry = () => {
    setList(null);
    setAttempt((n) => n + 1);
  };

  /** Remplace les coches enregistrées de la semaine affichée */
  const updateChecks = (change: (current: ShoppingCheck[]) => ShoppingCheck[]) => {
    updateView((view) => ({ ...view, checks: change(view.checks) }));
  };

  // Coche enregistrée tout de suite à l'écran, annulée si le serveur refuse
  const toggleItem = async (item: ShoppingItem, quantity = item.to_buy) => {
    setExtraError("");
    setNotice("");
    const wasChecked = isItemChecked(item, checks);
    const others = (current: ShoppingCheck[]) => current.filter((check) => check.ingredient_id !== item.id || check.unit !== item.unit);
    const previous = checks.find((check) => check.ingredient_id === item.id && check.unit === item.unit);
    updateChecks((current) => (wasChecked ? others(current) : [...others(current), { ingredient_id: item.id, unit: item.unit, quantity }]));
    const body = { week, ingredient_id: item.id, unit: item.unit, quantity, checked: !wasChecked };
    const kept = await sendCheck(
      { kind: "item", ...body, name: item.name },
      "/api/shopping-list/checks",
      { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
    );
    if (!kept) {
      updateChecks((current) => (previous ? [...others(current), previous] : others(current)));
      setExtraError(`« ${item.name} » n’a pas pu être ${wasChecked ? "décoché" : "coché"}. Réessayez.`);
    }
  };

  // Group by category
  const { visibleItems, visibleExtras, remaining } = shoppingView(items, extras, checks, remainingOnly);
  const grouped = visibleItems.reduce(
    (acc, item) => {
      const cat = item.category || "Autre";
      if (!acc[cat]) acc[cat] = [];
      acc[cat].push(item);
      return acc;
    },
    {} as Record<string, ShoppingItem[]>
  );

  // Compteur calculé sur les articles de la semaine affichée
  const estimate = (item: ShoppingItem) => {
    const bought = checks.find(c => c.ingredient_id === item.id && c.unit === item.unit && c.quantity >= item.to_buy);
    return (bought?.quantity ?? purchase(item.to_buy, item.pack_size)?.quantity ?? item.to_buy) * (item.unit_price ?? 0);
  };
  const priced = items.filter(item => item.unit_price);
  const totalItems = items.length + extras.length;
  const checkedCount = totalItems - remaining;

  return (
    <div className="min-h-screen bg-warm-50 dark:bg-gray-950 pb-8">
      {/* Header */}
      <div className="px-5 pt-12 pb-1">
        <div className="flex items-center gap-3 mb-3">
          <div className="flex-1">
            <h1 className="font-display text-[28px] font-bold leading-tight tracking-tight text-ink dark:text-white">Courses</h1>
            <p className="text-sm text-gray-500 dark:text-gray-400">
              {loading ? "…" : failed ? "Liste indisponible" : `${checkedCount}/${totalItems} article${totalItems > 1 ? "s" : ""}${readOnly ? " · hors connexion" : ""}`}
            </p>
          </div>
          {!loading && !failed && !readOnly && (
            <button type="button" onClick={() => setAdding(true)}
              className="flex h-11 items-center gap-1.5 rounded-full bg-primary-500 px-4 text-sm font-semibold text-white">
              <Plus size={18} aria-hidden="true" /> Ajouter
            </button>
          )}
        </div>

        <PurchaseLinks from="courses"/>
        {/* Week navigation */}
        <div className="flex items-center justify-between">
          <button
            aria-label="Semaine précédente"
            onClick={() => setCurrentWeek(subWeeks(currentWeek, 1))}
            className="flex size-11 items-center justify-center rounded-full bg-gray-100 dark:bg-gray-700"
          >
            <ChevronLeft size={18} className="dark:text-white" />
          </button>
          <div className="text-center">
            <p className="text-sm font-medium text-gray-900 dark:text-white">
              {format(currentWeek, "d MMM", { locale: fr })} -{" "}
              {format(addDays(currentWeek, 6), "d MMM yyyy", { locale: fr })}
            </p>
          </div>
          <button
            aria-label="Semaine suivante"
            onClick={() => setCurrentWeek(addWeeks(currentWeek, 1))}
            className="flex size-11 items-center justify-center rounded-full bg-gray-100 dark:bg-gray-700"
          >
            <ChevronRight size={18} className="dark:text-white" />
          </button>
        </div>
      </div>

      {/* Content */}
      <div className="px-4 mt-4">
        {!loading && !failed && !readOnly && week===format(startOfWeek(parseISO(today),{weekStartsOn:1}),"yyyy-MM-dd") &&
          <Recurring key={week} week={week} revision={live+attempt} refresh={()=>setAttempt(n=>n+1)}/>}
        {loading ? (
          <div className="bg-white dark:bg-gray-800 rounded-xl p-8 text-center">
            <div className="animate-spin w-8 h-8 border-4 border-primary-500 border-t-transparent rounded-full mx-auto" />
            <p className="text-sm text-gray-500 dark:text-gray-400 mt-3">Calcul de la liste...</p>
          </div>
        ) : failed ? (
          <div role="alert" className="bg-white dark:bg-gray-800 rounded-xl p-8 text-center">
            <ShoppingCart size={40} className="mx-auto text-gray-300 dark:text-gray-600" />
            <p className="font-medium text-gray-600 dark:text-gray-300 mt-3">Liste impossible à charger</p>
            <p className="text-sm text-gray-400 dark:text-gray-500 mt-1">Vérifiez la connexion, puis réessayez.</p>
            <button type="button" onClick={retry} className="mt-4 h-10 rounded-full bg-primary-500 px-5 text-sm font-semibold text-white">
              Réessayer
            </button>
            {otherSaved && (
              <button type="button" onClick={() => setCurrentWeek(parseISO(otherSaved.week))}
                className="mt-3 block w-full text-sm font-semibold text-primary-700 underline underline-offset-2 dark:text-primary-300">
                Voir la liste enregistrée de la semaine du {format(parseISO(otherSaved.week), "d MMMM", { locale: fr })}
              </button>
            )}
          </div>
        ) : totalItems === 0 && !readOnly ? (
          <div className="bg-white dark:bg-gray-800 rounded-xl p-8 text-center">
            <ShoppingCart size={40} className="mx-auto text-gray-300 dark:text-gray-600" />
            <p className="font-medium text-gray-600 dark:text-gray-300 mt-3">
              Rien à acheter cette semaine
            </p>
            <p className="text-sm text-gray-400 dark:text-gray-500 mt-1">
              Planifiez des recettes, ou ajoutez vos propres articles
            </p>
            <button type="button" onClick={() => setAdding(true)}
              className="mt-4 inline-flex h-11 items-center gap-1.5 rounded-full bg-primary-500 px-5 text-sm font-semibold text-white">
              <Plus size={18} aria-hidden="true" /> Ajouter un article
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            {saved && (
              <div role="status" className="flex items-start gap-3 rounded-xl bg-accent-100 p-3 text-sm text-accent-800 dark:bg-accent-900/40 dark:text-accent-100">
                <CloudOff size={20} className="mt-0.5 shrink-0" aria-hidden="true" />
                <p>
                  <span className="font-semibold">Hors connexion.</span> Liste enregistrée le {format(new Date(saved.savedAt), "EEEE d MMMM 'à' HH:mm", { locale: fr })}.
                  {" "}Vos coches sont gardées sur l’appareil et enregistrées au retour de la connexion
                  {queued > 0 ? ` (${queued} en attente)` : ""}. Les ajouts reviendront avec la connexion.
                  <button type="button" onClick={retry} className="ml-1 font-semibold underline underline-offset-2">Réessayer</button>
                </p>
              </div>
            )}
            {/* Progress bar */}
            {priced.length > 0 && <p className="rounded-xl bg-white p-3 text-sm dark:bg-gray-800">
              <strong>Panier estimé · {euros(priced.reduce((sum,item)=>sum+estimate(item),0))}</strong>
              <span className="block">{priced.length}/{items.length} ingrédients chiffrés · derniers prix du foyer, hors ajouts manuels</span>
            </p>}
            {totalItems > 0 && (
              <div className="bg-white dark:bg-gray-800 rounded-xl p-3">
                <div className="mb-2 flex items-center justify-between gap-2 text-sm">
                  <strong role="status">{remaining ? remaining + " à acheter" : "Tout est coché"}</strong>
                  <button type="button" aria-pressed={remainingOnly} onClick={() => setRemainingOnly(value => !value)}
                    className="min-h-11 rounded-xl bg-primary-100 px-3 font-semibold text-primary-800 dark:bg-primary-900 dark:text-primary-100">
                    {remainingOnly ? "Tout afficher" : "Masquer les cochés"}
                  </button>
                </div>
                <div className="h-2 bg-gray-100 dark:bg-gray-700 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-primary-500 rounded-full transition-all duration-300"
                    style={{ width: `${(checkedCount / totalItems) * 100}%` }}
                  />
                </div>
              </div>
            )}

            {toPutAway.length > 0 && !readOnly && queued === 0 && sending === 0 && (
              <button type="button" onClick={() => { setNotice(""); setPuttingAway(true); }}
                className="flex w-full items-center gap-3 rounded-xl bg-primary-50 p-3 text-left ring-[1.5px] ring-inset ring-primary-200 dark:bg-primary-900/30 dark:ring-primary-800">
                <PackageCheck size={22} className="shrink-0 text-primary-600 dark:text-primary-300" aria-hidden="true" />
                <span className="flex-1">
                  <span className="block text-sm font-semibold text-gray-900 dark:text-white">Ranger mes courses</span>
                  <span className="block text-xs text-gray-500 dark:text-gray-400">
                    {toPutAway.length} article{toPutAway.length > 1 ? "s" : ""} coché{toPutAway.length > 1 ? "s" : ""} à mettre au garde-manger
                  </span>
                </span>
                <ChevronRight size={18} className="text-gray-400" aria-hidden="true" />
              </button>
            )}

            {!readOnly && queued > 0 && (
              <div role="status" className="flex items-center gap-3 rounded-xl bg-accent-100 px-3.5 py-2.5 text-sm text-accent-800 dark:bg-accent-900/40 dark:text-accent-100">
                <CloudOff size={18} className="shrink-0" aria-hidden="true" />
                <p className="flex-1">
                  {queued} coche{queued > 1 ? "s" : ""} en attente d’envoi.{toPutAway.length > 0 ? " Envoyez-les avant de ranger vos courses." : ""}
                </p>
                <button type="button" onClick={() => setAttempt((n) => n + 1)} className="font-semibold underline underline-offset-2">Envoyer</button>
              </div>
            )}

            {notice && (
              <p role="status" className="rounded-xl bg-primary-50 px-3.5 py-2.5 text-sm text-primary-800 dark:bg-primary-900/30 dark:text-primary-100">{notice}</p>
            )}

            {extraError && (
              <p role="alert" className="rounded-xl bg-red-50 px-3.5 py-2.5 text-sm text-red-800 dark:bg-red-950/50 dark:text-red-200">{extraError}</p>
            )}

            {visibleExtras.length > 0 && (
              <div>
                <h3 className="text-sm font-medium text-gray-500 dark:text-gray-400 mb-2">Ajoutés par vous</h3>
                <ul className="bg-white dark:bg-gray-800 rounded-xl overflow-hidden shadow-sm">
                  {visibleExtras.map((extra, idx) => {
                    const quantity = extraQuantityLabel(extra);
                    return (
                      <li key={extra.id} className={`flex items-center ${idx < visibleExtras.length - 1 ? "border-b border-gray-100 dark:border-gray-700" : ""} ${extra.checked ? "bg-gray-50 dark:bg-gray-750" : ""}`}>
                        <button type="button" role="checkbox" aria-checked={extra.checked} onClick={() => toggleExtra(extra)} disabled={extra.stored}
                          className="flex min-w-0 flex-1 items-center gap-3 p-3 text-left">
                          <div className={`w-6 h-6 rounded-full border-2 flex items-center justify-center flex-shrink-0 transition-colors ${
                            extra.checked ? "bg-primary-500 border-primary-500" : "border-gray-300 dark:border-gray-600"}`}>
                            {extra.checked && <Check size={14} className="text-white" />}
                          </div>
                          <p className={`min-w-0 flex-1 font-medium text-sm break-words ${extra.checked ? "line-through text-gray-400 dark:text-gray-500" : "text-gray-900 dark:text-white"}`}>
                            {extra.name}
                            {extra.stored && <span className="block text-xs font-normal text-primary-600 no-underline dark:text-primary-400">Rangé au garde-manger</span>}
                          </p>
                        </button>
                        {!readOnly && <>
                        <button type="button" onClick={() => setEditing(extra)}
                          aria-label={quantity ? `Modifier la quantité de ${extra.name} : ${quantity}` : `Ajouter une quantité à ${extra.name}`}
                          className={`flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm ${quantity
                            ? "bg-gray-100 font-semibold text-gray-800 dark:bg-gray-700 dark:text-gray-100"
                            : "text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-700"}`}>
                          {quantity || "Quantité"}
                          <Pencil size={13} aria-hidden="true" />
                        </button>
                        <button type="button" onClick={() => removeExtra(extra)} aria-label={`Retirer ${extra.name}`}
                          className="mr-1 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-gray-400 hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-gray-700">
                          <X size={18} />
                        </button>
                        </>}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}

            {Object.entries(grouped).map(([category, categoryItems]) => (
              <div key={category}>
                <h3 className="text-sm font-medium text-gray-500 dark:text-gray-400 mb-2">{category}</h3>
                <div className="bg-white dark:bg-gray-800 rounded-xl overflow-hidden shadow-sm">
                  {categoryItems.map((item, idx) => {
                    const isChecked = isItemChecked(item, checks);
                    const bought = checks.find(c => c.ingredient_id === item.id && c.unit === item.unit)?.quantity;
                    return (
                      <div key={`${week}-${item.id}-${item.unit}`} className={idx < categoryItems.length - 1 ? "border-b border-gray-100 dark:border-gray-700" : ""}>
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={isChecked}
                        onClick={() => toggleItem(item)}
                        className={`w-full flex items-center gap-3 p-3 text-left transition-colors ${
                          isChecked ? "bg-gray-50 dark:bg-gray-750" : ""}`}
                      >
                        <div
                          className={`w-6 h-6 rounded-full border-2 flex items-center justify-center flex-shrink-0 transition-colors ${
                            isChecked
                              ? "bg-primary-500 border-primary-500"
                              : "border-gray-300 dark:border-gray-600"
                          }`}
                        >
                          {isChecked && <Check size={14} className="text-white" />}
                        </div>
                        <div className="flex-1">
                          <p
                            className={`font-medium text-sm transition-all ${
                              isChecked
                                ? "line-through text-gray-400 dark:text-gray-500"
                                : "text-gray-900 dark:text-white"
                            }`}
                          >
                            {item.name}
                          </p>
                          <p className="text-xs text-gray-500 dark:text-gray-400">
                            {quantityText(item.to_buy, item.unit)}
                            {item.unit_price && <span> · ≈ {euros(estimate(item))}</span>}
                            {isChecked && bought && bought > item.to_buy ? <strong> · acheté {quantityText(bought, item.unit)}</strong> : null}
                            {item.in_pantry > 0 && (
                              <span className="text-primary-600 dark:text-primary-400">
                                {" "}(déjà {quantityText(item.in_pantry, item.unit)} en stock)
                              </span>
                            )}
                            {item.to_check && (
                              <span className="font-semibold text-accent-700 dark:text-accent-200"> · date dépassée au garde-manger, à vérifier</span>
                            )}
                          </p>
                        </div>
                      </button>
                      {!isChecked && !readOnly && <PackChoice name={item.name} needed={item.to_buy} unit={item.unit} size={item.pack_size}
                        buy={quantity => toggleItem(item, quantity)} />}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <AddShoppingExtraSheet open={adding} week={week} onClose={() => setAdding(false)} onAdded={added} onUnsure={() => setAttempt((n) => n + 1)} />
      <PutAwaySheet open={puttingAway} week={week} today={today} candidates={toPutAway} onClose={() => setPuttingAway(false)}
        onDone={(message, refs) => {
          // Coches de ces articles encore gardées sur l'appareil : obsolètes, le rangement a effacé la coche
          dropPutAway(week, refs);
          refreshQueued();
          setPuttingAway(false);
          setNotice(message);
          setAttempt((n) => n + 1);
        }} />
      <EditShoppingExtraSheet extra={editing} onClose={() => setEditing(null)} onSaved={added} />
    </div>
  );
}
