import type { PoolClient } from "pg";

/** Sérialise la création des lignes de stock et le rangement, même si deux membres
 * ajoutent en même temps un ingrédient absent. Le verrou dure jusqu'à la fin de la transaction. */
export async function lockKitchen(client: PoolClient, user: number) {
  const { rows } = await client.query(
    "SELECT h.id FROM households h JOIN household_members m ON m.household_id=h.id WHERE m.user_id=$1 FOR UPDATE OF h",
    [user]
  );
  if (!rows.length) throw new Error("Foyer indisponible");
  const member = await client.query("SELECT household_id FROM household_members WHERE user_id=$1 FOR SHARE", [user]);
  if (member.rows[0]?.household_id !== rows[0].id) throw new Error("Foyer modifié pendant la requête");
}
