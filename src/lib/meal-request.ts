import { addDays, format, isValid, parseISO } from "date-fns";
import type { Household } from "./household";
import type { Diners } from "./family-meal";

const weekdays = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
const months = "janvier fevrier mars avril mai juin juillet aout septembre octobre novembre decembre".split(" ");
const numbers = "zero un deux trois quatre cinq six sept huit neuf dix onze douze".split(" ");
const numberPattern = "(?:\\d+|une|" + numbers.join("|") + ")";
const numberOf = (word: string) => word === "une" ? 1 : /^\d+$/.test(word) ? Number(word) : numbers.indexOf(word);
const iso = (date: Date) => format(date, "yyyy-MM-dd");
const normalize = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .replace(/œ/g, "oe").replace(/['’]/g, " ").replace(/[^a-z0-9/\-]+/g, " ").trim();

const slots = [
  ["petit-dejeuner", "petit[ -]dejeuner|petit[ -]dej|matin"],
  ["dejeuner", "midi|dejeuner"],
  ["diner", "soir|diner|souper"],
  ["collation", "gouter|collation"],
] as const;

export interface MealRequest {
  dish: string;
  date?: string;
  slot?: string;
  people?: number;
  names?: string[];
  guests?: number;
  issue?: string;
}

/** Analyse locale d'un seul repas. Une date sans année désigne la prochaine occurrence. */
export function parseMealRequest(input: string, today: string): MealRequest {
  const request: MealRequest = { dish: "" };
  const base = parseISO(today);
  let text = normalize(input).replace(/\b(?:svp|s il (?:te|vous) plait)\b/g, " ").trim()
    .replace(/\bpour (?=(?:le |ce )?(?:aujourd|demain|apres[ -]demain|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|soir|matin|midi|\d+\/|\d+ (?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)))/g, "");
  if (/\b\d+\/\d+\/\d{1,3}\b/.test(text)) request.issue = "Écrivez l’année sur quatre chiffres.";
  const setDay = (value: string) => {
    if (!isValid(parseISO(value)) || value.startsWith("0000")) request.issue = "Date invalide. Vérifiez le jour et le mois.";
    else if (request.date && request.date !== value) request.issue = "Indiquez une seule date par repas.";
    else request.date = value;
    return " ";
  };
  const calendarDate = (d: string, m: number, y?: string) => {
    const build = (year: number) => [year, String(m).padStart(2, "0"), d.padStart(2, "0")].join("-");
    const year = y ? Number(y) : base.getFullYear();
    const value = build(year);
    return setDay(!y && value < today ? build(year + 1) : value);
  };
  text = text.replace(/\b\d{4}-\d{2}-\d{2}\b/g, setDay)
    .replace(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?\b/g, (_, d, m, y) => calendarDate(d, Number(m), y))
    .replace(new RegExp("\\b(\\d{1,2})(?:er)? (" + months.join("|") + ")(?: (\\d{4}))?\\b", "g"),
      (_, d, m, y) => calendarDate(d, months.indexOf(m) + 1, y))
    .replace(/\b(apres[ -]demain|demain|aujourd hui|aujourdhui)\b/g, word =>
      setDay(iso(addDays(base, word.startsWith("apres") ? 2 : word === "demain" ? 1 : 0))));
  text = text.replace(new RegExp("\\b(" + weekdays.join("|") + ")( prochain)?\\b", "g"), (_, weekday, next) => {
    const index = weekdays.indexOf(weekday);
    if (request.date && parseISO(request.date).getDay() === index) return " ";
    const delta = (index - base.getDay() + 7) % 7;
    return setDay(iso(addDays(base, delta || (next ? 7 : 0))));
  });
  for (const [slot, pattern] of slots) {
    text = text.replace(new RegExp("\\b(ce |cet |le |a |au |pour le |pour ce )?(" + pattern + ")\\b", "g"), (_, prefix) => {
      if (request.slot && request.slot !== slot) request.issue = "Indiquez un seul moment de la journée.";
      request.slot = slot;
      if (prefix?.includes("ce") && !request.date) setDay(today);
      return " ";
    });
  }
  text = text.replace(new RegExp("\\b(?:avec |et )?(" + numberPattern + ") invites?\\b", "g"), (_, n) => {
    request.guests = numberOf(n);
    if (request.guests > 50) request.issue = "Prévoyez au maximum 50 invités.";
    return " ";
  });
  // « pour une fête » n'est pas un nombre de convives : « un » / « une » exigent « personne » ou la fin de la phrase.
  const headcount = "(?:(?:un|une)(?= (?:personnes?|convives?|pers)\\b| *$)|\\d+|" + numbers.filter(n => n !== "un").join("|") + ")";
  text = text.replace(new RegExp("\\b(?:pour |on sera |nous serons )(" + headcount + ")(?: personnes?| convives?| pers)?\\b", "g"), (_, n) => {
    if (request.people !== undefined) request.issue = "Précisez un seul nombre de personnes.";
    request.people = numberOf(n);
    if (!request.people || request.people > 100) request.issue = "Indiquez entre 1 et 100 personnes.";
    return " ";
  });
  text = text.replace(/\s+/g, " ").trim().replace(/\b(pour )?(toute la famille|tout le foyer|tout le monde|la famille|nous tous)\b/g, " ");
  // Ne pas confondre « pour demain » avec le prénom d'un convive.
  // « pour une fête », « pour le goûter des enfants » : la suite décrit le plat, pas des prénoms.
  text = text.trim().replace(/\bpour (.+)$/, (whole, names: string) => {
    if (/^(?:un|une|le|la|les|l|des|du|de|d|mon|ma|mes|ton|ta|tes|son|sa|ses|nos|vos|leurs?)\b/.test(names.trim())) return whole;
    request.names = names.trim().replace(/^(moi) seul[e]?$/, "$1").split(/\s+et\s+/);
    return " ";
  });
  request.dish = text.replace(/\s+/g, " ").trim()
    .replace(/^(?:(?:je (?:voudrais|veux|souhaite|vais)|j aimerais|on (?:mange|voudrait|veut)|ajoute|prevois|planifie|programme|manger|faire|cuisiner|preparer|des|du|un|une|les|le|la|de la|de l|l|pour|ce|au)\b *)+/, "")
    .replace(/(?:^| )(?:pour|le|ce|au|avec|s il te plait|svp)$/, "").trim();
  if (request.names && request.people) request.issue = "Précisez les prénoms ou le nombre de personnes, au choix.";
  return request;
}

export function suggestDiners(request: MealRequest, home: Household, me?: number): { diners: Diners; note?: string } {
  const members = home.members.map(p => ({ id: p.id, portions: 1 }));
  const profiles = home.profiles.map(p => ({ id: p.id, portions: p.portions }));
  const guests = request.guests ?? 0;
  const empty: Diners = { members: [], profiles: [], guests: 0 };
  if (request.names) {
    const people = [
      ...home.members.map((p, i) => ({ kind: "members" as const, name: normalize(p.name), part: members[i] })),
      ...home.profiles.map((p, i) => ({ kind: "profiles" as const, name: normalize(p.name), part: profiles[i] })),
    ];
    const chosen: Diners = { members: [], profiles: [], guests };
    for (const name of request.names) {
      const matches = people.filter(p => name === "moi" ? p.kind === "members" && p.part.id === me : p.name === name);
      if (matches.length !== 1) return { diners: empty, note: "Prénom inconnu ou ambigu. Sélectionnez les convives." };
      const person = matches[0];
      if (!chosen[person.kind].includes(person.part)) chosen[person.kind].push(person.part);
    }
    return { diners: chosen };
  }
  const count = members.length + profiles.length;
  if (request.people && request.people < count) {
    return { diners: empty, note: `Choisissez les ${request.people} personnes prévues parmi les membres du foyer.` };
  }
  const extra = (request.people ?? count) - count + guests;
  if (extra > 50) return { diners: empty, note: "Ajustez les convives. Le maximum est de 50 invités." };
  return { diners: { members, profiles, guests: extra } };
}

export interface RecipeChoice {
  id: number;
  name: string;
  ingredient_names: string | null;
  foods?: string[];
  can_share?: boolean;
  calories: number;
  servings: number;
  avg_rating: number;
  is_favorite: boolean;
}

const ignored = ["au", "aux", "de", "du", "des", "la", "le", "les", "et", "avec", "en", "sans", "pour", "un", "une", "sur", "son", "sa", "ses", "mon", "ma", "mes"];
const keywords = (s: string) => normalize(s).split(/[ -]+/).filter(w => w.length > 1 && !ignored.includes(w))
  .map(word => word.length > 3 ? word.replace(/s$/, "") : word);

/**
 * Titres exacts en premier, puis titres partiels et enfin ingrédients. Les recettes qui reprennent
 * tous les mots passent seules ; à défaut (« gâteau fête »), celles qui en reprennent une partie.
 */
export function matchRecipes(recipes: RecipeChoice[], dish: string) {
  const scored = scoreRecipes(recipes, dish);
  const complete = scored.filter(r => r.all);
  return (complete.length ? complete : scored)
    .sort((a, b) => Number(b.exact) - Number(a.exact) || b.score - a.score)
    .map(r => r.recipe);
}

function scoreRecipes(recipes: RecipeChoice[], dish: string) {
  const words = keywords(dish);
  if (!words.length) return [];
  return recipes.map(recipe => {
    const title = keywords(recipe.name);
    const ingredients = keywords(recipe.ingredient_names || "");
    const hits = words.map(w => title.some(t => t.includes(w)) ? 2 : ingredients.some(t => t.includes(w)) ? 1 : 0);
    const exact = title.join(" ") === words.join(" ");
    return { recipe, exact, all: hits.every(Boolean), score: hits.reduce((n: number, h) => n + h, 0) };
  }).filter(r => r.score > 0);
}

/**
 * « Sauce pour pâtes » : quand aucun prénom ne correspond au foyer et que la phrase complète
 * désigne une recette, la suite après « pour » fait partie du plat.
 */
export function resolveRequest(request: MealRequest, home: Household | null | undefined, recipes: RecipeChoice[] | null | undefined): MealRequest {
  if (!request.names || !recipes?.length) return request;
  const known = home ? [...home.members, ...home.profiles].map(p => normalize(p.name)) : [];
  if (request.names.some(name => name === "moi" || known.includes(name))) return request;
  const dish = [request.dish, "pour", ...request.names].filter(Boolean).join(" ");
  // Seule une recette qui reprend tous les mots (« sauce » et « pâtes ») justifie de lire « pour » ainsi.
  if (!scoreRecipes(recipes, dish).some(r => r.all)) return request;
  const resolved: MealRequest = { ...request, dish };
  delete resolved.names;
  if (resolved.issue === "Précisez les prénoms ou le nombre de personnes, au choix.") delete resolved.issue;
  return resolved;
}
