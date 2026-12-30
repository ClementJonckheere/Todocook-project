import { NextResponse } from "next/server";
import { getAuthUser, UNAUTHENTICATED_RESPONSE } from "@/lib/auth";
import { parseJsonBody, parseQuery } from "@/lib/api-validation";
import { familyMealCreateSchema, familyMealQuerySchema, familyMealUpdateSchema, idQuerySchema } from "@/lib/schemas";
import { createFamilyMeal, deleteFamilyMeal, familyMealById, familyMeals, updateFamilyMeal } from "@/lib/family-meals-server";
import { familyTransaction } from "@/lib/family-route";

export const dynamic = "force-dynamic";

/** Repas du foyer de la période, visibles par tous les membres. */
export async function GET(request: Request) {
  const user = await getAuthUser(request);
  if (!user) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
  const parsed = parseQuery(request, familyMealQuerySchema);
  if (parsed.response) return parsed.response;
  try {
    return NextResponse.json(await familyMeals(user.id, parsed.data.startDate, parsed.data.endDate));
  } catch (error) {
    console.error("GET /api/family-meals error:", error);
    return NextResponse.json({ error: "Erreur serveur" }, { status: 500 });
  }
}

/** Prévoit une recette du foyer pour plusieurs convives (membres, profils sans compte, invités). */
export async function POST(request: Request) {
  const user = await getAuthUser(request);
  if (!user) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
  const parsed = await parseJsonBody(request, familyMealCreateSchema);
  if (parsed.response) return parsed.response;
  return familyTransaction("POST /api/family-meals", async (client) => {
    const { id, created } = await createFamilyMeal(client, user.id, parsed.data);
    return NextResponse.json(await familyMealById(client, user.id, id), { status: created ? 201 : 200 });
  });
}

/** Change les convives d'un repas pas encore servi. */
export async function PATCH(request: Request) {
  const user = await getAuthUser(request);
  if (!user) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
  const parsed = await parseJsonBody(request, familyMealUpdateSchema);
  if (parsed.response) return parsed.response;
  return familyTransaction("PATCH /api/family-meals", async (client) => {
    await updateFamilyMeal(client, user.id, parsed.data);
    return NextResponse.json(await familyMealById(client, user.id, parsed.data.id));
  });
}

/** Retire un repas pas encore servi, pour tous ses convives. */
export async function DELETE(request: Request) {
  const user = await getAuthUser(request);
  if (!user) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
  const parsed = parseQuery(request, idQuerySchema);
  if (parsed.response) return parsed.response;
  return familyTransaction("DELETE /api/family-meals", async (client) => {
    await deleteFamilyMeal(client, user.id, parsed.data.id);
    return NextResponse.json({ success: true });
  });
}
