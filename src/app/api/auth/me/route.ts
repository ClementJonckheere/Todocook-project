import { NextResponse } from "next/server";
import { getAuthUser } from "@/lib/auth";
import { query } from "@/lib/db";

export const dynamic = "force-dynamic";

// Sans session valide (absente, expirée ou révoquée) : 200 avec null, et non 401.
// Ne pas être connecté est un état normal (page de connexion), pas une erreur : le navigateur
// n'affiche plus « Failed to load resource: 401 » dans la console à chaque visite.
export async function GET() {
  try {
    const user = await getAuthUser();
    if (!user) {
      return NextResponse.json(null);
    }

    const { rows } = await query("SELECT u.*, home_of(u.id) AS household_id FROM users u WHERE u.id = $1", [user.id]);
    if (rows.length === 0) {
      return NextResponse.json(null);
    }

    const userData = rows[0];
    delete userData.password_hash;
    return NextResponse.json(userData);
  } catch (error) {
    console.error("Auth me error:", error);
    return NextResponse.json({ error: "Erreur serveur" }, { status: 500 });
  }
}
