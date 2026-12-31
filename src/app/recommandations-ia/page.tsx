import { redirect } from "next/navigation";

// Les anciens favoris ouvrent désormais les suggestions de saison.
export default function PreviousRecommendations() {
  redirect("/suggestions-recettes");
}
