import { totalPortions, type Diners } from "./family-meal";
import { z } from "zod";
import { isMatch } from "date-fns";
import { MEAL_LABELS, type MealType } from "./food-journal";
import { ACTIVITY_LEVEL_KEYS, GENDERS, NUTRITION_GOALS, SPORT_TYPE_KEYS } from "./nutrition";

/* ---------- Briques communes ---------- */

const PG_INT_MAX = 2147483647;

/** "", null et undefined comptent comme « non renseigné ». */
const blankToUndefined = (value: unknown) => (value === "" || value === null ? undefined : value);

/** Nombre, éventuellement envoyé en texte par un formulaire ("72", "72,5"). */
const numeric = (value: unknown) => {
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value.replace(",", ".").trim());
    return Number.isNaN(n) ? value : n;
  }
  return value;
};

export const optionalNumber = (schema: z.ZodNumber) =>
  z.preprocess((value) => numeric(blankToUndefined(value)), schema.optional());

export const requiredNumber = (schema: z.ZodNumber) => z.preprocess(numeric, schema);

/** Identifiant SERIAL Postgres (accepte "12" comme 12). */
export const id = z.preprocess(
  numeric,
  z
    .number({ error: (issue) => (issue.input === undefined ? "Identifiant requis" : "Identifiant invalide") })
    .int("Identifiant invalide")
    .positive("Identifiant invalide")
    .max(PG_INT_MAX, "Identifiant invalide")
);

/** Texte nettoyé (espaces de début et de fin retirés). */
export const text = (max: number) => z.string().trim().max(max, `${max} caractères maximum`);
export const requiredText = (max: number, label = "Ce champ") =>
  z.string({ error: `${label} est requis` }).trim().min(1, `${label} est requis`).max(max, `${max} caractères maximum`);
export const optionalText = (max: number) => z.preprocess(blankToUndefined, text(max).optional());

/** Date calendaire AAAA-MM-JJ valide (2026-02-30 est refusé). */
export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date attendue au format AAAA-MM-JJ")
  .refine((value) => isMatch(value, "yyyy-MM-dd"), "Date invalide");

export const mealType = z.enum(Object.keys(MEAL_LABELS) as [MealType, ...MealType[]], { error: "Repas invalide" });

export const httpsUrl = z
  .string()
  .trim()
  .max(2000)
  .refine((value) => /^https:\/\//i.test(value), "L'URL doit commencer par https://");

/* ---------- Profil et authentification ---------- */

export const gender = z.enum(GENDERS, { error: "Sexe invalide" });
export const activityLevel = z.enum(ACTIVITY_LEVEL_KEYS as [string, ...string[]], { error: "Niveau d'activité invalide" });
export const sportType = z.enum(SPORT_TYPE_KEYS as [string, ...string[]], { error: "Type de sport invalide" });
export const nutritionGoal = z.enum(NUTRITION_GOALS as [string, ...string[]], { error: "Objectif invalide." });

const age = z.number().int("L'âge doit être un nombre entier").min(10, "L'âge doit être entre 10 et 120 ans").max(120, "L'âge doit être entre 10 et 120 ans");
const weight = z.number().min(20, "Le poids doit être entre 20 et 300 kg").max(300, "Le poids doit être entre 20 et 300 kg");
const height = z.number().min(100, "La taille doit être entre 100 et 250 cm").max(250, "La taille doit être entre 100 et 250 cm");

export const email = z.string({ error: "email est requis" }).trim().toLowerCase().max(254).pipe(z.email("Email invalide"));
export const newPassword = z
  .string({ error: "password est requis" })
  .min(8, "Le mot de passe doit contenir au moins 8 caractères")
  .max(200, "Le mot de passe ne doit pas dépasser 200 caractères");

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().max(254).default(""),
  password: z.string().max(200).default(""),
});

const profileFields = {
  age: optionalNumber(age),
  weight: optionalNumber(weight),
  height: optionalNumber(height),
  gender: z.preprocess(blankToUndefined, gender.optional()),
  activity_level: z.preprocess(blankToUndefined, activityLevel.optional()),
  sport_type: z.preprocess(blankToUndefined, sportType.optional()),
  nutrition_goal: z.preprocess(blankToUndefined, nutritionGoal.optional()),
};

export const registerSchema = z.object({
  email,
  password: newPassword,
  first_name: requiredText(100, "first_name"),
  last_name: requiredText(100, "last_name"),
  ...profileFields,
});

export const profileUpdateSchema = z.object({
  first_name: z.preprocess(blankToUndefined, requiredText(100, "first_name").optional()),
  last_name: z.preprocess(blankToUndefined, requiredText(100, "last_name").optional()),
  ...profileFields,
  daily_calorie_goal: optionalNumber(z.number().int().min(500, "Objectif calorique entre 500 et 10000 kcal").max(10000, "Objectif calorique entre 500 et 10000 kcal")),
  daily_protein_goal: optionalNumber(z.number().min(0).max(1000)),
  daily_carbs_goal: optionalNumber(z.number().min(0).max(1000)),
  daily_fat_goal: optionalNumber(z.number().min(0).max(1000)),
});

export const nutritionCalculateSchema = z.object({
  age: requiredNumber(age),
  weight: requiredNumber(weight),
  height: requiredNumber(height),
  gender,
  activity_level: activityLevel,
  sport_type: z.preprocess(blankToUndefined, sportType.optional()),
  nutrition_goal: z.preprocess(blankToUndefined, nutritionGoal.default("maintien")),
});

export const dinnerExclusionSchema = z.object({ id, excluded: z.boolean({ error: "excluded doit être un booléen" }) });

/* ---------- Ingrédients et garde-manger ---------- */

const per100g = optionalNumber(z.number().min(0).max(1000, "Valeur pour 100 g entre 0 et 1000"));

export const ingredientCreateSchema = z.object({
  name: requiredText(200, "name"),
  barcode: optionalText(50),
  calories: per100g,
  protein: per100g,
  carbs: per100g,
  fat: per100g,
  fiber: per100g,
  unit: optionalText(20),
  image_url: z.preprocess(blankToUndefined, httpsUrl.optional()),
  brand: optionalText(200),
  category: optionalText(100),
});

export const ingredientQuerySchema = z.object({
  view: z.literal("picker").optional(),
  id: id.optional(),
  search: optionalText(100),
});

/** Date de péremption : AAAA-MM-JJ, ou null pour l'effacer. */
const expiryDate = isoDate.nullable();

/** Type de date : DLC (« à consommer jusqu'au ») ou DDM (« de préférence avant ») ; null = inconnu. */
export const dateTypeSchema = z.enum(["dlc", "ddm"], { error: "Type de date invalide" }).nullable();

export const pantryAddSchema = z.object({
  ingredient_id: id,
  quantity: optionalNumber(z.number().positive("La quantité doit être positive").max(100000)),
  unit: optionalText(20),
  expires_at: expiryDate.optional(),
  date_type: dateTypeSchema.optional(),
  /** Identifiant de l'ajout, réutilisé quand l'application renvoie le même ajout après une coupure */
  request_id: z.uuid({ error: "Identifiant d'ajout invalide" }).optional(),
});

/** Date et/ou type de plusieurs lots d'un aliment, désignés par leur identifiant. */
const lotChangesSchema = z.array(z.object({
  lot_id: id,
  expires_at: expiryDate.optional(),
  date_type: dateTypeSchema.optional(),
}).refine((lot) => lot.expires_at !== undefined || lot.date_type !== undefined, "Rien à modifier sur ce lot"))
  .min(1).max(100);

export const pantryUpdateSchema = z.object({
  expected_quantity: z.number().nonnegative().optional(),
  id,
  /** Lot précis à modifier (fiche de l'aliment) ; sans lot, la modification porte sur l'aliment entier */
  lot_id: id.optional(),
  quantity: z.number({ error: "Quantité invalide" }).min(0, "La quantité ne peut pas être négative").max(100000).optional(),
  expires_at: expiryDate.optional(),
  date_type: dateTypeSchema.optional(),
  /**
   * Date et/ou type de plusieurs lots, enregistrés avec la quantité dans la même transaction : la fiche
   * envoie tout en une requête, appliquée entièrement ou pas du tout.
   */
  lots: lotChangesSchema.optional(),
})
  .refine((value) => value.quantity !== undefined || value.expires_at !== undefined || value.date_type !== undefined || value.lots !== undefined, "Rien à modifier")
  .refine((value) => value.lots === undefined || (value.lot_id === undefined && value.expires_at === undefined && value.date_type === undefined),
    "Indiquez les lots dans « lots » seulement, avec la quantité totale")
  .refine((value) => value.lots === undefined || new Set(value.lots.map((lot) => lot.lot_id)).size === value.lots.length, "Un lot apparaît deux fois");

/**
 * Dates et types modifiés dans la fiche avant de congeler ou décongeler : enregistrés dans la même
 * transaction que le déplacement (la vérification de la DLC s'appuie sur eux), tout ou rien.
 */
const pantryMoveEditSchema = z.object({
  expires_at: expiryDate.optional(),
  date_type: dateTypeSchema.optional(),
  lots: lotChangesSchema.optional(),
})
  .refine((value) => value.expires_at !== undefined || value.date_type !== undefined || value.lots !== undefined, "Rien à modifier")
  .refine((value) => value.lots === undefined || (value.expires_at === undefined && value.date_type === undefined),
    "Indiquez les lots dans « lots » seulement")
  .refine((value) => value.lots === undefined || new Set(value.lots.map((lot) => lot.lot_id)).size === value.lots.length, "Un lot apparaît deux fois");

/** Congeler une partie d'un aliment (vers « congelateur ») ou la décongeler (vers « frais »). */
export const pantryMoveSchema = z.object({
  id,
  /** Lot à déplacer ; par défaut, les lots qui expirent le plus tôt */
  lot_id: id.optional(),
  quantity: z.number({ error: "Quantité requise" }).positive("La quantité doit être positive").max(100000),
  to: z.enum(["frais", "congelateur"], { error: "Destination invalide" }),
  /** Date de la partie déplacée ; par défaut +6 mois au congélateur, +2 jours après décongélation */
  expires_at: isoDate.optional(),
  /** Date du jour de l'utilisateur (son fuseau) */
  today: isoDate.optional(),
  /** Dates et types modifiés dans la fiche, enregistrés avec le déplacement */
  edit: pantryMoveEditSchema.optional(),
  /** Identifiant du déplacement, gardé lors d'un nouvel essai : le stock n'est jamais déplacé deux fois */
  move_key: z.uuid("Clé de déplacement invalide").optional(),
});

export const idQuerySchema = z.object({ id });

/** État d'un déplacement dont la fiche n'a pas reçu la réponse (GET /api/pantry/move). */
export const moveKeyQuerySchema = z.object({ move_key: z.uuid("Clé de déplacement invalide") });

/** EAN-8, UPC-A (12), EAN-13 ou GTIN-14 : uniquement des chiffres. */
export const barcodeQuerySchema = z.object({
  barcode: z
    .string({ error: "Code-barres requis" })
    .trim()
    .regex(/^\d{8,14}$/, "Code-barres invalide : 8 à 14 chiffres attendus"),
});

/* ---------- Recettes ---------- */

const minutes = optionalNumber(z.number().int().min(0).max(1440, "Durée maximale : 1440 minutes"));
const servings = optionalNumber(z.number().int("Nombre de portions entier").min(1).max(100));

export const recipeCreateSchema = z.object({
  name: requiredText(200, "name"),
  description: optionalText(2000),
  instructions: optionalText(5000),
  prep_time: minutes,
  cook_time: minutes,
  servings,
  image_url: z.preprocess(blankToUndefined, httpsUrl.optional()),
  is_public: z.boolean().optional(),
  ingredients: z
    .array(
      z.object({
        ingredient_id: id,
        quantity: requiredNumber(z.number().positive("Chaque ingrédient doit avoir une quantité positive").max(100000)),
        unit: optionalText(20),
      })
    )
    .max(100, "100 ingrédients maximum")
    .default([])
    .refine(
      (items) => new Set(items.map((item) => item.ingredient_id)).size === items.length,
      "Chaque ingrédient doit apparaître une seule fois."
    ),
});

export const ratingSchema = z.object({
  recipe_id: id,
  rating: z.number({ error: "rating est requis" }).int("La note doit être un entier entre 1 et 5").min(1, "La note doit être un entier entre 1 et 5").max(5, "La note doit être un entier entre 1 et 5"),
  comment: z.preprocess(blankToUndefined, z.string().max(1000, "Le commentaire ne doit pas dépasser 1000 caractères").optional()),
});

export const favoriteSchema = z.object({ recipe_id: id });
export const favoriteDeleteQuerySchema = z.object({ recipeId: id });

export const similarRecipesSchema = z.object({
  recipeId: id,
  limit: optionalNumber(z.number().int().min(1).max(20)),
});

/** Import d'un export TodoCook : seules les recettes sont importées. */
export const IMPORT_MAX_RECIPES = 200;
export const IMPORT_MAX_BYTES = 2 * 1024 * 1024;
const IMPORT_FORMAT_ERROR = "Fichier d'import invalide : un export TodoCook (liste « recipes ») est attendu.";

const nutrientTotal = optionalNumber(z.number().min(0).max(100000));

export const importSchema = z.object({
  recipes: z
    .array(
      z.object({
        name: requiredText(200, "Nom de recette"),
        description: optionalText(2000),
        instructions: optionalText(5000),
        prep_time: minutes,
        cook_time: minutes,
        servings,
        calories: nutrientTotal,
        protein: nutrientTotal,
        carbs: nutrientTotal,
        fat: nutrientTotal,
        // L'export produit [{ name: null, … }] pour une recette sans ingrédient : ces entrées sont ignorées
        ingredients: z.preprocess(
          (value) => (Array.isArray(value) ? value.filter((item) => item && item.name != null) : value ?? []),
          z
            .array(
              z.object({
                name: requiredText(200, "Nom d'ingrédient"),
                quantity: optionalNumber(z.number().positive().max(100000)),
                unit: optionalText(20),
              })
            )
            .max(100, "100 ingrédients maximum par recette")
        ),
      }),
      { error: IMPORT_FORMAT_ERROR }
    )
    .max(IMPORT_MAX_RECIPES, `${IMPORT_MAX_RECIPES} recettes maximum par import`),
  // Recette du fichier portant le nom d'une recette personnelle : l'ignorer (défaut) ou en importer une copie
  homonyms: z.enum(["skip", "copy"]).optional(),
}, { error: IMPORT_FORMAT_ERROR });

/* ---------- Planning et journal ---------- */

const portions = (max: number) => z.number().min(0).max(max, `${max} portions maximum`);

export const mealPlanCreateSchema = z.object({
  /** Recette à cuisiner, ou plat déjà préparé dont on sert des portions (prep_id) */
  recipe_id: id.optional(),
  prep_id: id.optional(),
  date: isoDate,
  meal_type: mealType.default("dejeuner"),
  planned_portions: optionalNumber(portions(100).positive("Portion prévue invalide")).transform((value) => value ?? 1),
  /** Identifiant de l'ajout : renvoyé après une coupure, il ne crée pas un second repas */
  request_id: z.uuid("Identifiant de requête invalide").optional(),
  /** Repas déjà mangé (« J'en mange une » depuis un plat préparé) */
  eaten: z.boolean().optional(),
  /** Date locale du client */
  today: isoDate.optional(),
}).refine((data) => (data.recipe_id === undefined) !== (data.prep_id === undefined), {
  message: "Indiquez une recette ou un plat préparé.",
  path: ["recipe_id"],
});

export const mealPlanConsumeSchema = z.object({
  id,
  portions: requiredNumber(portions(100)),
  /** Date locale du client */
  today: isoDate.optional(),
});

export const dateRangeQuerySchema = z.object({
  startDate: isoDate.optional(),
  endDate: isoDate.optional(),
});

export const foodJournalCreateSchema = z.object({
  date: isoDate,
  meal_type: mealType,
  grams: z.number({ error: "Quantité requise" }).positive("La quantité doit être positive").max(10000, "10 000 maximum"),
  /** Unité de la quantité : « ml » seulement pour un produit vendu en ml (valeurs pour 100 ml) */
  unit: z.enum(["g", "ml"], { error: "Unité invalide" }).optional(),
  ingredient_id: id,
  entry_key: z.uuid("Clé de saisie invalide"),
  /** L'aliment vient du garde-manger : il en est retiré (false par défaut, comme les anciens clients). */
  from_pantry: z.boolean({ error: "from_pantry doit être un booléen" }).optional(),
});

/** « Reprendre mon dernier repas » : dernier repas de ce type avant `before` (le jour affiché). */
export const repeatMealQuerySchema = z.object({ meal_type: mealType, before: isoDate });

/** Plusieurs aliments ajoutés au même repas en un geste ; chacun garde sa clé d'idempotence. */
export const repeatMealCreateSchema = z.object({
  date: isoDate,
  meal_type: mealType,
  /** Retirer du garde-manger ce qui y est au frais (le serveur vérifie le stock lui-même). */
  from_pantry: z.boolean({ error: "from_pantry doit être un booléen" }),
  items: z.array(z.object({
    ingredient_id: id,
    grams: z.number({ error: "Quantité requise" }).positive("La quantité doit être positive").max(10000, "10 000 maximum"),
    unit: z.enum(["g", "ml"], { error: "Unité invalide" }).optional(),
    entry_key: z.uuid("Clé de saisie invalide"),
  })).min(1, "Choisissez au moins un aliment").max(20, "20 aliments maximum"),
});

export const foodJournalUpdateSchema = z.object({
  id,
  grams: z.number({ error: "Quantité requise" }).positive("La quantité doit être positive").max(10000, "10 000 maximum"),
  meal_type: mealType,
  from_pantry: z.boolean({ error: "from_pantry doit être un booléen" }).optional(),
});

export const dateQuerySchema = z.object({ date: isoDate });

/**
 * Totaux consommés : un jour (`date`) ou les `days` derniers jours jusqu'à `end` inclus.
 * `end` est la date du jour du client (son fuseau) ; à défaut, celle du fuseau de l'application.
 */
export const dailyLogsQuerySchema = z.object({
  date: isoDate.optional(),
  end: isoDate.optional(),
  days: z.coerce.number().int().catch(30).transform((days) => Math.min(Math.max(days, 1), 365)).default(30),
});

/* ---------- Listes de courses ---------- */

export const shoppingListCreateSchema = z.object({ title: requiredText(200, "Le titre") });
export const shoppingListUpdateSchema = z.object({ title: requiredText(200, "Le titre").optional() });
export const shoppingItemCreateSchema = z.object({ name: requiredText(200, "Le nom") });
export const shoppingItemUpdateSchema = z.object({ checked: z.boolean({ error: "checked doit être un booléen" }) });
export const listParamsSchema = z.object({ id });

/** Lundi d'une semaine (les articles ajoutés à la main sont rangés par semaine) */
const weekStart = isoDate.refine((value) => new Date(`${value}T00:00:00Z`).getUTCDay() === 1, "La semaine doit commencer un lundi");
const extraQuantity = z.number({ error: "Quantité invalide" }).positive("La quantité doit être positive").max(100000, "100 000 maximum");

export const shoppingExtrasQuerySchema = z.object({ week: weekStart });
/** Ingrédient du catalogue (ingredient_id, nom et unité repris du catalogue) ou texte libre (name) */
export const shoppingExtraCreateSchema = z.object({
  week: weekStart,
  ingredient_id: id.optional(),
  // Uniquement des espaces : comme non renseigné
  name: optionalText(100).transform((value) => value || undefined),
  quantity: extraQuantity.optional(),
  unit: optionalText(20).transform((value) => value || undefined),
  /** Identifiant de l'ajout, réutilisé par l'application quand elle réessaie après une coupure */
  request_id: z.uuid({ error: "Identifiant d'ajout invalide" }).optional(),
}).refine((value) => value.ingredient_id !== undefined || value.name !== undefined, { message: "Choisissez un ingrédient ou saisissez un article", path: ["name"] });
/**
 * Coche, quantité (null : sans quantité) et unité (null ou "" : sans unité ; absente : inchangée).
 * Un article sans quantité n'a jamais d'unité.
 */
export const shoppingExtraUpdateSchema = z.object({
  checked: z.boolean({ error: "checked doit être un booléen" }).optional(),
  quantity: extraQuantity.nullable().optional(),
  unit: text(20).nullable().optional().transform((value) => (value === "" ? null : value)),
}).refine((value) => value.checked !== undefined || value.quantity !== undefined || value.unit !== undefined, { message: "Rien à modifier" });
export const listItemParamsSchema = z.object({ id, itemId: id });
export const shoppingChecksQuerySchema = z.object({ week: weekStart });
/** Coche d'un ingrédient calculé de la liste (ingrédient + unité d'affichage), avec la quantité à acheter à ce moment */
export const shoppingCheckSchema = z.object({
  week: weekStart,
  ingredient_id: id,
  unit: requiredText(20, "L'unité"),
  quantity: z.number({ error: "Quantité invalide" }).min(0, "Quantité invalide").max(1000000, "Quantité invalide"),
  checked: z.boolean({ error: "checked doit être un booléen" }),
});

/* ---------- Compte ---------- */

const currentPassword = z.string({ error: "Mot de passe actuel requis" }).min(1, "Mot de passe actuel requis").max(200);

export const changePasswordSchema = z
  .object({ current_password: currentPassword, new_password: newPassword })
  .refine((data) => data.current_password !== data.new_password, {
    path: ["new_password"],
    message: "Le nouveau mot de passe doit être différent de l'actuel",
  });

export const changeEmailSchema = z.object({ email, password: currentPassword });

export const deleteAccountSchema = z.object({
  password: currentPassword,
  confirmation: z.literal("SUPPRIMER", { error: "Tapez SUPPRIMER pour confirmer la suppression du compte" }),
});

export const forgotPasswordSchema = z.object({ email: z.string().trim().toLowerCase().max(254).pipe(z.email("Email invalide")) });

export const resetPasswordSchema = z.object({
  token: z.string({ error: "Lien invalide" }).regex(/^[A-Za-z0-9_-]{20,200}$/, "Lien invalide ou expiré"),
  password: newPassword,
});

/** « Ranger mes courses » : quantité réellement achetée, unité, date et rangement de chaque article coché */
const putAwayFields = {
  quantity: z.number({ error: "Quantité invalide" }).positive("La quantité doit être positive").max(100000, "Quantité trop grande"),
  unit: requiredText(20, "L'unité"),
  expires_at: expiryDate.optional(),
  storage: z.enum(["frais", "congelateur"], { error: "Rangement invalide" }),
};
export const putAwaySchema = z.object({
  week: weekStart,
  items: z.array(z.discriminatedUnion("source", [
    /** Ingrédient calculé de la liste, désigné par sa coche (ingrédient + unité de la liste) */
    z.object({ source: z.literal("check"), ingredient_id: id, list_unit: requiredText(20, "L'unité de la liste"), ...putAwayFields }),
    /** Article ajouté à la main (ingrédient du catalogue) */
    z.object({ source: z.literal("extra"), extra_id: id, ...putAwayFields }),
  ], { error: "Article invalide" })).min(1, "Aucun article à ranger").max(100, "Trop d'articles"),
  /** Identifiant du rangement, réutilisé quand l'application renvoie la même demande après une coupure */
  request_id: z.uuid({ error: "Identifiant de rangement invalide" }).optional(),
});

/* ---------- Pesées et progression ---------- */

export const weightLogSchema = z.object({
  date: isoDate,
  weight: requiredNumber(weight),
});

export const progressQuerySchema = z.object({
  today: isoDate.optional(),
  weeks: z.preprocess(
    (value) => (value === undefined || value === "" ? undefined : Number(value)),
    z.number().int("Nombre de semaines invalide").min(4, "Entre 4 et 26 semaines").max(26, "Entre 4 et 26 semaines").default(8),
  ),
});

/* ---------- Plats cuisinés en avance ---------- */

export const prepStorage = z.enum(["frais", "congelateur"], { error: "Conservation invalide" });

/** « J'ai cuisiné N portions » depuis un repas du planning : le reste est gardé pour plus tard. */
export const mealPrepCreateSchema = z.object({
  request_id: z.uuid("Identifiant de requête invalide"),
  meal_plan_id: id,
  portions: requiredNumber(z.number().positive("Nombre de portions invalide").max(100, "100 portions maximum")),
  storage: prepStorage.default("frais"),
  /** Date locale du client */
  today: isoDate.optional(),
});

export const mealPrepUpdateSchema = z.object({
  id,
  action: z.enum(["freeze", "thaw", "discard"], { error: "Action invalide" }),
  /** Portions jetées (par défaut : toutes les portions libres) */
  portions: optionalNumber(z.number().positive("Nombre de portions invalide").max(100)),
  /** Date locale du client */
  today: isoDate.optional(),
  /** « Jeter » : identifiant réutilisé après une coupure (les portions ne sont jetées qu'une fois) */
  request_id: z.uuid("Identifiant de requête invalide").optional(),
});

export const mealPrepQuerySchema = z.object({ today: isoDate.optional() });

/* ---------- Gaspillage ---------- */

export const wasteReason = z.enum(["perime", "abime", "trop", "reste", "autre"], { error: "Motif invalide" });

/** « Jeter » un aliment du garde-manger : quantité dans l'unité de l'article, lot précis facultatif. */
export const wasteCreateSchema = z.object({
  request_id: z.uuid("Identifiant de requête invalide"),
  pantry_item_id: id,
  quantity: requiredNumber(z.number().positive("Quantité invalide").max(100000, "Quantité trop grande")),
  reason: wasteReason.optional(),
  lot_id: id.optional(),
  /** Date locale du client */
  today: isoDate.optional(),
});

export const wasteQuerySchema = z.object({
  today: isoDate.optional(),
  weeks: z.preprocess(
    (value) => (value === undefined || value === "" ? undefined : Number(value)),
    z.number().int("Nombre de semaines invalide").min(4, "Entre 4 et 26 semaines").max(26, "Entre 4 et 26 semaines").default(4),
  ),
});

/* ---------- Repas du foyer ---------- */

const share = z.number().positive("Portion invalide").max(10, "10 portions maximum par personne");
const diners = {
  /** Membres du foyer qui mangent (comptes), avec leur part */
  members: z.array(z.object({ id, portions: share })).max(30).default([]),
  /** Profils sans compte qui mangent */
  profiles: z.array(z.object({ id, portions: share })).max(30).default([]),
  /** Portions des invités */
  guests: optionalNumber(z.number().min(0).max(50, "50 portions d’invités maximum")).transform((value) => value ?? 0),
};
const distinct = (list: { id: number }[]) => new Set(list.map((entry) => entry.id)).size === list.length;
const someone = (data: { members: unknown[]; profiles: unknown[]; guests: number }) =>
  data.members.length + data.profiles.length > 0 || data.guests > 0;

const canCook = (data: Diners) => totalPortions(data) > 0 && totalPortions(data) <= 100;
export const familyMealCreateSchema = z.object({
  home: id.optional(),
  recipe_id: id,
  date: isoDate,
  meal_type: mealType.default("diner"),
  ...diners,
  request_id: z.uuid("Identifiant de requête invalide"),
})
  .refine((data) => distinct(data.members) && distinct(data.profiles), { message: "Convive en double." })
  .refine(someone, { message: "Choisissez au moins un convive." })
  .refine(canCook, { message: "Le repas doit compter entre 0,01 et 100 portions." });

export const familyMealUpdateSchema = z.object({ id, ...diners })
  .refine((data) => distinct(data.members) && distinct(data.profiles), { message: "Convive en double." })
  .refine(someone, { message: "Choisissez au moins un convive." })
  .refine(canCook, { message: "Le repas doit compter entre 0,01 et 100 portions." });

/** « Repas servi » : portions cuisinées (au moins celles du repas) et conservation du reste */
export const familyMealServeSchema = z.object({
  id,
  request_id: z.uuid("Identifiant de requête invalide"),
  cooked: optionalNumber(z.number().positive("Nombre de portions invalide").max(100, "100 portions maximum")),
  storage: prepStorage.default("frais"),
  today: isoDate.optional(),
});

export const familyMealQuerySchema = z.object({ startDate: isoDate, endDate: isoDate });

export const slotSchema = z.object({ date: isoDate, meal_type: mealType });
export const choiceSchema = slotSchema.extend({
  home: id.optional(),
  request_id: z.uuid(),
  recipe_id: id.optional(),
  draft: z.string().min(1).max(200).optional(),
  // Une cible précise, ou l'accord explicite pour conserver les plats du créneau.
  replace: z.string().regex(/^(empty|keep|(family|personal):\d+:\d+)$/),
  planned_portions: z.number().positive().max(100).optional(),
  ...diners,
}).refine(data => Boolean(data.recipe_id) !== Boolean(data.draft), { message: "Choisissez une seule recette." })
  .refine(data => data.planned_portions !== undefined ? !someone(data) :
    data.home && distinct(data.members) && distinct(data.profiles) && someone(data) && canCook(data),
  { message: "Vérifiez les convives et les portions." });
