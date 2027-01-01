"use client";

import { useKitchenRevision } from "@/lib/use-kitchen-sync";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Leaf, Plus, Search, Snowflake } from "lucide-react";
import { addDays, format, parseISO, startOfWeek } from "date-fns";
import { apiUrl } from "@/lib/api";
import { useToday } from "@/lib/use-today";
import { compareExpiry, freshness, type Freshness } from "@/lib/expiry";
import { quantityText } from "@/lib/units";
import { extraQuantityLabel, type ShoppingExtra } from "@/lib/shopping-extras";
import { isItemChecked, type ShoppingCheck } from "@/lib/shopping-checks";
import { PantryItemSheet, type PantryLine, type PantryUpdate } from "@/components/pantry/PantryItemSheet";
import { AddPantrySheet } from "@/components/pantry/AddPantrySheet";
import { PurchaseLinks } from "@/components/shopping/PurchaseLinks";
import { Toast } from "@/components/ui/Toast";

interface ShoppingItem {
  id: number;
  name: string;
  category: string | null;
  unit: string;
  to_buy: number;
  to_check?: boolean;
}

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

export default function GardeMangerPage() {
  const today = useToday();
  const [tab, setTab] = useState<"stock" | "courses">("stock");
  const [storage, setStorage] = useState<"all" | "frais" | "congelateur">("all");
  const [expanded, setExpanded] = useState(false);
  const [search, setSearch] = useState("");
  const [items, setItems] = useState<PantryLine[] | null>(null);
  const [shopping, setShopping] = useState<ShoppingItem[] | null>(null);
  // Articles ajoutés à la main à la liste de la semaine (seuls ceux pas encore achetés sont montrés)
  const [extras, setExtras] = useState<ShoppingExtra[]>([]);
  const [revision, setRevision] = useState(0);
  // Aliment ouvert : la fiche suit la ligne rechargée (stock à jour), pas une copie prise à l'ouverture
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const selected = (selectedId !== null && items?.find((line) => line.id === selectedId)) || null;
  const open = (item: PantryLine) => {
    setSelectedId(item.id);
    setRevision((n) => n + 1);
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
    setRevision((n) => n + 1);
  }, []);

  const weekStart = format(startOfWeek(parseISO(today), { weekStartsOn: 1 }), "yyyy-MM-dd");
  const weekEnd = format(addDays(parseISO(weekStart), 6), "yyyy-MM-dd");

  // Erreur ou coupure : on garde le dernier stock affiché (jamais un faux garde-manger vide) et on le signale
  const [stockError, setStockError] = useState(false);
  const [shoppingError, setShoppingError] = useState(false);
  const retry = () => setRevision((n) => n + 1);
  const live = useKitchenRevision("stock meals recipes shopping");
  useEffect(() => {
    let active = true;
    fetchList<PantryLine>(apiUrl("/api/pantry"))
      .then((data) => { if (active) { setItems(data); setStockError(false); } })
      .catch(() => { if (active) setStockError(true); });
    Promise.all([
      fetchList<ShoppingItem>(apiUrl(`/api/shopping-list?startDate=${weekStart}&endDate=${weekEnd}&today=${today}`)),
      fetchList<ShoppingExtra>(apiUrl(`/api/shopping-list/extras?week=${weekStart}`)),
      fetchList<ShoppingCheck>(apiUrl(`/api/shopping-list/checks?week=${weekStart}`)),
    ])
      // Les ingrédients déjà cochés dans la liste de courses ne sont plus « à acheter »
      .then(([data, added, checks]) => {
        if (active) { setShopping(data.filter((item) => !isItemChecked(item, checks))); setExtras(added); setShoppingError(false); }
      })
      .catch(() => { if (active) setShoppingError(true); });
    return () => { active = false; };
  }, [revision, weekStart, weekEnd, today, live]);

  const term = normalize(search.trim());
  const visible = (items ?? []).filter(item =>
    (storage === "all" || item.storage === storage) &&
    (item.storage !== "congelateur" || Number(item.quantity) > 0) &&
    (!term || normalize(item.name).includes(term))
  );
  const fresh = visible.filter((item) => item.storage === "frais").sort((a, b) => compareExpiry(a.expires_at, b.expires_at));
  // Une ligne de congélateur vidée (tout a été décongelé) n'a plus d'intérêt
  const frozen = visible.filter((item) => item.storage === "congelateur").sort((a, b) => compareExpiry(a.expires_at, b.expires_at));
  const inStock = (items ?? []).filter((item) => Number(item.quantity) > 0);
  const priority = (items ?? [])
    .filter((item) => item.storage === "frais" && Number(item.quantity) > 0)
    .map((item) => ({ item, state: freshness(item.expires_at, today, item.date_type) }))
    .filter(({ state }) => state.expired || state.tone === "warning")
    .sort((a, b) => compareExpiry(a.item.expires_at, b.item.expires_at));
  const groups = groupBy(fresh, (item) => item.category || "Autres");
  const shoppingGroups = groupBy(shopping ?? [], (item) => item.category || "Autres");
  const toBuyExtras = extras.filter((extra) => !extra.checked);

  return (
    <div className="min-h-screen bg-warm-50 px-5 pb-8 pt-12 text-ink dark:bg-gray-950 dark:text-white">
      <header className="flex items-end justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <h1 className="font-display text-[30px] font-bold leading-tight tracking-tight">Garde-manger</h1>
          <span className="text-[13px] text-muted dark:text-gray-400">
            {items === null ? (stockError ? "Stock indisponible" : "…") : `${inStock.length} aliment${inStock.length > 1 ? "s" : ""} en stock`}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <Link href="/gaspillage" aria-label="Gaspillage" className="flex h-11 w-11 items-center justify-center rounded-full bg-white text-primary-500 dark:bg-gray-900 dark:text-primary-300">
            <Leaf size={20} aria-hidden="true" />
          </Link>
          <button type="button" onClick={() => setAdding(true)} aria-label="Ajouter un aliment" className="flex h-11 w-11 items-center justify-center rounded-full bg-primary-500 text-white active:scale-95">
            <Plus size={20} strokeWidth={2.2} aria-hidden="true" />
          </button>
        </div>
      </header>

      <PurchaseLinks from="stock"/>
      <div role="tablist" aria-label="Affichage" className="mt-5 flex gap-1 rounded-full bg-warm-200 p-1 dark:bg-gray-900">
        <button type="button" role="tab" aria-selected={tab === "stock"} onClick={() => setTab("stock")}
          className={`min-h-11 shrink-0 rounded-full px-3 text-sm transition ${tab === "stock" ? "bg-white font-semibold shadow-card dark:bg-gray-700" : "font-medium text-muted dark:text-gray-400"}`}>
          En stock
        </button>
        <button type="button" role="tab" aria-selected={tab === "courses"} onClick={() => setTab("courses")}
          className={`min-h-11 flex-1 rounded-full px-2 text-sm transition ${tab === "courses" ? "bg-white font-semibold shadow-card dark:bg-gray-700" : "font-medium text-muted dark:text-gray-400"}`}>
          Courses de la semaine{shopping ? ` · ${shopping.length + toBuyExtras.length}` : ""}
        </button>
      </div>

      {tab === "stock" && stockError && items !== null && <RefreshError label="Stock impossible à actualiser" onRetry={retry} />}
      {tab === "courses" && shoppingError && shopping !== null && <RefreshError label="Liste de courses impossible à actualiser" onRetry={retry} />}

      {tab === "stock" ? (
        <div className="mt-4 flex flex-col gap-5">
          <label className="flex h-12 items-center gap-2.5 rounded-full bg-white px-4 dark:bg-gray-900">
            <Search size={18} className="text-muted" aria-hidden="true" />
            <span className="sr-only">Rechercher dans le garde-manger</span>
            <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Rechercher un aliment"
              className="min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted" />
          </label>

          <div role="group" aria-label="Lieu de stockage" className="flex gap-1">
            {([["all", "Tout"], ["frais", "Frais"], ["congelateur", "Congélateur"]] as const).map(([key, label]) => (
              <button type="button" key={key} aria-pressed={storage === key} onClick={() => setStorage(key)}
                className={`min-h-11 flex-auto rounded-full px-2 text-sm font-semibold ${storage === key ? "bg-primary-700 text-white" : "bg-white dark:bg-gray-900"}`}>
                {label}
              </button>
            ))}
          </div>

          {!term && storage !== "congelateur" && priority.length > 0 && (
            <section aria-labelledby="priorite" className="flex flex-col gap-2.5 rounded-card bg-accent-100 p-4 dark:bg-accent-900/30">
              <h2 id="priorite" className="text-[15px] font-semibold text-accent-800 dark:text-accent-100">À vérifier en priorité · {priority.length}</h2>
              {(expanded ? priority : priority.slice(0, 2)).map(({ item, state }, index) => {
                const action = priorityAction(state, item.date_type);
                return (
                  <div key={item.id} className={`flex flex-col gap-2 ${index > 0 ? "border-t border-accent-200 pt-2.5 dark:border-accent-800" : ""}`}>
                    <div className="flex items-baseline justify-between gap-3 text-sm">
                      <span>{item.name} · {quantityText(item.quantity, item.unit)}</span>
                      <span className={`shrink-0 font-semibold ${state.tone === "danger" ? "text-red-800 dark:text-red-300" : state.tone === "ok" ? "text-primary-700 dark:text-primary-200" : "text-accent-700 dark:text-accent-200"}`}>
                        {state.label}
                      </span>
                    </div>
                    {action.recipe ? (
                      <Link href={`/suggestions-recettes?aliment=${item.ingredient_id}`} className="inline-flex min-h-11 items-center self-start rounded-full bg-white px-3.5 text-[13px] font-semibold text-accent-800 dark:bg-gray-900 dark:text-accent-100">
                        {action.label}
                      </Link>
                    ) : (
                      <button type="button" onClick={() => open(item)} className="inline-flex min-h-11 items-center self-start rounded-full bg-white px-3.5 text-[13px] font-semibold text-accent-800 dark:bg-gray-900 dark:text-accent-100">
                        {action.label}
                      </button>
                    )}
                  </div>
                );
              })}
              {priority.length > 2 && (
                <button type="button" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}
                  className="min-h-11 text-sm font-semibold underline">
                  {expanded ? "Réduire" : "Voir les " + priority.length + " alertes"}
                </button>
              )}
            </section>
          )}

          {items === null && stockError ? (
            <LoadError title="Garde-manger impossible à charger" onRetry={retry} />
          ) : items === null ? (
            <div aria-busy="true" className="flex flex-col gap-2">
              {[0, 1, 2].map((i) => <div key={i} className="h-16 animate-shimmer rounded-[20px] bg-white dark:bg-gray-900" />)}
            </div>
          ) : visible.length === 0 ? (
            <div className="rounded-card bg-white p-6 text-center dark:bg-gray-900">
              <p className="text-[15px] font-semibold">{term ? "Aucun aliment ne correspond." : storage === "congelateur" ? "Congélateur vide." : storage === "frais" ? "Aucun produit frais." : "Votre garde-manger est vide."}</p>
              {!term && storage === "all" && <p className="mt-1 text-sm text-muted dark:text-gray-400">Ajoutez un aliment avec le bouton + ou scannez un produit.</p>}
            </div>
          ) : (
            <>
              {Object.entries(groups).map(([category, lines]) => (
                <section key={category} aria-labelledby={`rayon-${category}`} className="flex flex-col gap-2">
                  <h2 id={`rayon-${category}`} className="px-1 text-[13px] font-semibold text-muted dark:text-gray-400">{category}</h2>
                  <ul className="divide-y divide-warm-100 overflow-hidden rounded-[20px] bg-white dark:divide-gray-800 dark:bg-gray-900">
                    {lines.map((item) => <PantryRow key={item.id} item={item} today={today} onOpen={() => open(item)} />)}
                  </ul>
                </section>
              ))}
              {frozen.length > 0 && (
                <section aria-labelledby="congelateur" className="flex flex-col gap-2">
                  <h2 id="congelateur" className="flex items-center gap-1.5 px-1 text-[13px] font-semibold text-muted dark:text-gray-400">
                    <Snowflake size={14} aria-hidden="true" /> Congélateur
                  </h2>
                  <ul className="divide-y divide-warm-100 overflow-hidden rounded-[20px] bg-white dark:divide-gray-800 dark:bg-gray-900">
                    {frozen.map((item) => <PantryRow key={item.id} item={item} today={today} onOpen={() => open(item)} />)}
                  </ul>
                </section>
              )}
            </>
          )}
        </div>
      ) : (
        <div className="mt-4 flex flex-col gap-5">
          <p className="px-1 text-[13px] text-muted dark:text-gray-400">
            Pour les repas encore à manger cette semaine, une fois le garde-manger (frais et congelé) déduit, et les articles que vous avez ajoutés.
          </p>
          {shopping === null && shoppingError ? (
            <LoadError title="Liste de courses impossible à charger" onRetry={retry} />
          ) : shopping === null ? (
            <div aria-busy="true" className="h-32 animate-shimmer rounded-[20px] bg-white dark:bg-gray-900" />
          ) : shopping.length === 0 && toBuyExtras.length === 0 ? (
            <div className="rounded-card bg-white p-6 text-center text-[15px] font-semibold dark:bg-gray-900">Rien à acheter cette semaine.</div>
          ) : (
            <>
            {toBuyExtras.length > 0 && (
              <section className="flex flex-col gap-2">
                <h2 className="px-1 text-[13px] font-semibold text-muted dark:text-gray-400">Ajoutés par vous</h2>
                <ul className="divide-y divide-warm-100 overflow-hidden rounded-[20px] bg-white dark:divide-gray-800 dark:bg-gray-900">
                  {toBuyExtras.map((extra) => (
                    <li key={extra.id} className="flex items-center justify-between gap-3 px-4 py-3.5">
                      <span className="min-w-0 break-words text-[15px] font-semibold">{extra.name}</span>
                      <span className="shrink-0 font-numeric text-[15px] font-semibold">{extraQuantityLabel(extra)}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {Object.entries(shoppingGroups).map(([category, lines]) => (
              <section key={category} className="flex flex-col gap-2">
                <h2 className="px-1 text-[13px] font-semibold text-muted dark:text-gray-400">{category}</h2>
                <ul className="divide-y divide-warm-100 overflow-hidden rounded-[20px] bg-white dark:divide-gray-800 dark:bg-gray-900">
                  {lines.map((line) => (
                    <li key={`${line.id}-${line.unit}`} className="flex items-center justify-between gap-3 px-4 py-3.5">
                      <span className="flex flex-col gap-0.5">
                        <span className="text-[15px] font-semibold">{line.name}</span>
                        {line.to_check && <span className="text-xs font-semibold text-accent-700 dark:text-accent-200">Date dépassée au garde-manger · à vérifier</span>}
                      </span>
                      <span className="font-numeric text-[15px] font-semibold">{quantityText(line.to_buy, line.unit)}</span>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
            </>
          )}
          <Link href="/liste-courses" className="flex h-12 items-center justify-center rounded-full bg-ink text-[15px] font-semibold text-white dark:bg-white dark:text-ink">
            Ouvrir la liste de courses
          </Link>
          <p className="-mt-3 text-center text-[13px] text-muted dark:text-gray-400">Pour cocher vos achats ou ajouter des articles.</p>
        </div>
      )}

      <PantryItemSheet item={selected} today={today} onClose={() => setSelectedId(null)} onChanged={changed} />
      <AddPantrySheet open={adding} today={today} onClose={() => setAdding(false)} onAdded={changed} />
      <Toast message={toast} onDismiss={dismissToast} />
    </div>
  );
}

function PantryRow({ item, today, onOpen }: { item: PantryLine; today: string; onOpen: () => void }) {
  const state = freshness(item.expires_at, today, item.date_type);
  const empty = Number(item.quantity) <= 0;
  const subtitle = empty
    ? "Épuisé"
    : state.label || (item.expires_at ? "" : item.storage === "congelateur" ? "Sans date" : "Ajouter une date");
  const tone = empty ? "text-muted" : state.tone === "danger" ? "font-semibold text-red-800 dark:text-red-300"
    : state.tone === "warning" ? "font-semibold text-accent-700 dark:text-accent-200"
    : "text-muted dark:text-gray-400";
  return (
    <li>
      <button type="button" onClick={onOpen} className={`flex min-h-[64px] w-full items-center gap-3 px-4 py-3 text-left transition active:bg-warm-50 dark:active:bg-gray-800 ${empty ? "opacity-60" : ""}`}>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate text-[15px] font-semibold">{item.name}</span>
          {subtitle && <span className={`text-xs ${tone}`}>{subtitle}</span>}
        </span>
        <span className="font-numeric shrink-0 text-[15px] font-semibold">{quantityText(item.quantity, item.unit)}</span>
      </button>
    </li>
  );
}

/** Liste renvoyée par l'API ; une erreur serveur ou une réponse inattendue est une erreur, pas une liste vide. */
async function fetchList<T>(url: string): Promise<T[]> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  if (!Array.isArray(data)) throw new Error("Réponse inattendue");
  return data as T[];
}

/** Dernier état affiché gardé, actualisation impossible. */
function RefreshError({ label, onRetry }: { label: string; onRetry: () => void }) {
  return (
    <div role="alert" className="mt-4 flex items-center justify-between gap-3 rounded-2xl bg-accent-100 px-4 py-2.5 text-[13px] font-medium text-accent-800 dark:bg-accent-900/40 dark:text-accent-100">
      <span>{label}</span>
      <button type="button" onClick={onRetry} className="h-9 shrink-0 rounded-full bg-white px-3.5 text-[13px] font-semibold text-accent-800 dark:bg-gray-900 dark:text-accent-100">Réessayer</button>
    </div>
  );
}

/** Rien encore affiché et chargement impossible. */
function LoadError({ title, onRetry }: { title: string; onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-center gap-3 rounded-card bg-white p-6 text-center dark:bg-gray-900">
      <p className="text-[15px] font-semibold">{title}</p>
      <button type="button" onClick={onRetry} className="h-10 rounded-full bg-primary-500 px-5 text-sm font-semibold text-white">Réessayer</button>
    </div>
  );
}
