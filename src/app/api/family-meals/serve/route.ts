import { NextResponse } from "next/server";
import { getAuthUser, UNAUTHENTICATED_RESPONSE } from "@/lib/auth";
import { parseJsonBody, parseQuery } from "@/lib/api-validation";
import { familyMealServeSchema, idQuerySchema } from "@/lib/schemas";
import { familyMealById, serveFamilyMeal, unserveFamilyMeal } from "@/lib/family-meals-server";
import { familyTransaction } from "@/lib/family-route";
import { todayInAppTimezone } from "@/lib/timezone";

export const dynamic = "force-dynamic";

/** « Repas servi » : ingrédients retirés une fois, portion de chaque membre au journal, reste gardé. */
export async function POST(request: Request) {
  const user = await getAuthUser(request);
  if (!user) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
  const parsed = await parseJsonBody(request, familyMealServeSchema);
  if (parsed.response) return parsed.response;
  const today = parsed.data.today ?? todayInAppTimezone();
  return familyTransaction("POST /api/family-meals/serve", async (client) => {
    const result = await serveFamilyMeal(client, user.id, { ...parsed.data, today });
    const meal = await familyMealById(client, user.id, parsed.data.id);
    return NextResponse.json({ meal, kept: result.kept, prep_id: result.prepId, pantry: result.pantry }, { status: result.status });
  });
}

/** Annule le service : ingrédients remis au garde-manger, portions retirées des journaux. */
export async function DELETE(request: Request) {
  const user = await getAuthUser(request);
  if (!user) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
  const parsed = parseQuery(request, idQuerySchema);
  if (parsed.response) return parsed.response;
  return familyTransaction("DELETE /api/family-meals/serve", async (client) => {
    const pantry = await unserveFamilyMeal(client, user.id, parsed.data.id, todayInAppTimezone());
    return NextResponse.json({ success: true, pantry: pantry.not_restored.length ? pantry : {} });
  });
}
