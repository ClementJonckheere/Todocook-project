import { parseMealRequest, suggestDiners, matchRecipes, type RecipeChoice } from "@/lib/meal-request";
import { totalPortions } from "@/lib/family-meal";
import type { Household } from "@/lib/household";

const today = "2026-12-30";
const parse = (input: string) => parseMealRequest(input, today);
const home: Household = {
  id: 1, name: "Maison", archives: [], invitations: [],
  members: [
    { id: 1, role: "owner", can_invite: true, name: "Clément" },
    { id: 2, role: "adult", can_invite: false, name: "Julie" },
  ],
  profiles: [{ id: 1, name: "Léo", portions: 0.5 }],
};

describe("Repas en français", () => {
  it("comprend la demande complète et change d’année", () => {
    const request = parse("Je voudrais des lasagnes vendredi soir pour quatre personnes.");
    expect(request).toEqual({ dish: "lasagnes", date: "2027-01-01", slot: "diner", people: 4 });
    const { diners } = suggestDiners(request, home, 1);
    expect(diners.guests).toBe(1);
    expect(totalPortions(diners)).toBe(3.5);
  });
  it.each([
    ["Pour vendredi soir, des pâtes", "pates", "2027-01-01", "diner"],
    ["Du saumon pour demain midi", "saumon", "2026-12-31", "dejeuner"],
    ["Crêpes après-demain au petit déjeuner", "crepes", "2027-01-01", "petit-dejeuner"],
    ["Ce soir je veux manger du riz", "riz", today, "diner"],
    ["Tartine mercredi prochain au goûter", "tartine", "2027-01-06", "collation"],
    ["Pâtes au pesto le 3 janvier à midi", "pates au pesto", "2027-01-03", "dejeuner"],
    ["Soupe le 04/01/2027 au dîner", "soupe", "2027-01-04", "diner"],
    ["Saumon aujourd’hui midi", "saumon", today, "dejeuner"],
  ])("%s", (text, dish, date, slot) => expect(parse(text)).toMatchObject({ dish, date, slot }));
  it.each(["Riz le 31/02", "Riz le 29 février 2027", "Riz mardi et vendredi", "Soupe midi et soir", "Pâtes pour 0 personne"])(
    "rejette la demande ambiguë ou invalide %s", text => expect(parse(text).issue).toBeTruthy()
  );
  it("distingue comptes et profils même avec le même identifiant", () => {
    const req = parse("J’aimerais une omelette demain soir pour moi et Léo avec deux invités");
    expect(req.dish).toBe("omelette");
    expect(suggestDiners(req, home, 1).diners).toEqual({
      members: [{ id: 1, portions: 1 }], profiles: [{ id: 1, portions: 0.5 }], guests: 2,
    });
  });
  it("ne choisit personne arbitrairement", () => {
    for (const text of ["Pâtes pour 2", "Pâtes pour Alex"]) {
      expect(totalPortions(suggestDiners(parse(text), home, 1).diners)).toBe(0);
    }
    const namesakes = { ...home, profiles: [{ id: 1, name: "Clement", portions: 1 }] };
    expect(suggestDiners(parse("Riz pour Clément"), namesakes, 2).note).toBeTruthy();
  });
  it("place le titre exact avant les variantes, puis les ingrédients", () => {
    const recipe = (name: string, ingredient_names: string): RecipeChoice =>
      ({ name, ingredient_names, id: 1, calories: 0, servings: 1, avg_rating: 0, is_favorite: false });
    const list = [recipe("Gratin", "Pâtes"), recipe("Pâtes au pesto", ""), recipe("Pâtes", "")];
    expect(matchRecipes(list, "pates").map(r => r.name)).toEqual(["Pâtes", "Pâtes au pesto", "Gratin"]);
    expect(matchRecipes(list, "lasagnes")).toEqual([]);
  });
});
