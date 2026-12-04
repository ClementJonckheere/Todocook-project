import { MLRecipeRecommender } from "@/lib/ml-recommender";

const recipe = (id: number, ingredient_ids: number[]) =>
  ({ id, name: `R${id}`, calories: 500, protein: 20, carbs: 50, fat: 10, servings: 1, ingredient_ids });

describe("achats suggérés", () => {
  const recommender = new MLRecipeRecommender();
  recommender.initialize(
    [recipe(1, [10, 11]), recipe(2, [10, 12])],
    [{ id: 10, name: "Riz" }, { id: 11, name: "Crème" }, { id: 12, name: "Oignon" }]
  );

  it("utilise les manquants calculés par recette plutôt que la simple présence", () => {
    // Le riz est en stock mais en quantité insuffisante pour les deux recettes
    const missingByRecipe = new Map([[1, [10]], [2, [10]]]);
    const result = recommender.suggestIngredientsToBuy([10, 11, 12], 2, missingByRecipe);
    expect(result.map((s) => [s.ingredient.name, s.enablesRecipes])).toEqual([["Riz", 2]]);
  });

  it("sans manquants calculés : repli sur la présence en stock", () => {
    const result = recommender.suggestIngredientsToBuy([10, 11], 2);
    expect(result.map((s) => [s.ingredient.name, s.enablesRecipes])).toEqual([["Oignon", 1]]);
  });
});
