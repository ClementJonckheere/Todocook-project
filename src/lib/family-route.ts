import { NextResponse } from "next/server";
import type { PoolClient } from "pg";
import { getPool } from "@/lib/db";
import { FamilyRefusal } from "@/lib/family-meals-server";

/** Transaction des routes du repas du foyer : un refus métier devient une réponse, le reste une erreur 500. */
export async function familyTransaction(label: string, work: (client: PoolClient) => Promise<NextResponse>) {
  const client = await (await getPool()).connect();
  try {
    await client.query("BEGIN");
    const response = await work(client);
    await client.query("COMMIT");
    return response;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    if (error instanceof FamilyRefusal) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error(`${label} error:`, error);
    return NextResponse.json({ error: "Enregistrement impossible" }, { status: 500 });
  } finally {
    client.release();
  }
}
