import { NextResponse } from "next/server";
import type { PoolClient } from "pg";
import { getAuthUser, UNAUTHENTICATED_RESPONSE } from "@/lib/auth";
import { getPool } from "@/lib/db";
import { parseJsonBody } from "@/lib/api-validation";
import { changeHome, commandSchema, HouseholdError, readHome } from "@/lib/household-server";
import { sendHouseholdInvite } from "@/lib/mailer";
import { checkRateLimit, tooManyRequests } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

async function handle(request?: Request) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
  const parsed = request ? await parseJsonBody(request, commandSchema, 4096) : null;
  if (parsed?.response) return parsed.response;
  if (parsed) {
    if (!request?.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
      return NextResponse.json({ error: "Format JSON requis." }, { status: 415 });
    }
    const limit = checkRateLimit(`household:${user.id}`, 60, 60000);
    if (!limit.allowed) return tooManyRequests(limit.retryAfterSeconds);
  }
  const recipient = parsed?.data.action === "invite" ? parsed.data.email : undefined;
  if (recipient) {
    const limit = checkRateLimit(`invite-email:${user.id}`, 10, 3600000);
    if (!limit.allowed) return tooManyRequests(limit.retryAfterSeconds);
  }
  let db: PoolClient | undefined;
  try {
    db = await (await getPool()).connect();
    await db.query(parsed ? "BEGIN" : "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const result = parsed ? await changeHome(db, user.id, parsed.data) : {};
    const home = await readHome(db, user.id);
    await db.query("COMMIT");
    const headers = { "Cache-Control": "private, no-store" };
    if (request && recipient && "token" in result && result.token) {
      db.release();
      db = undefined;
      try {
        await sendHouseholdInvite(request, recipient, result.token);
        return NextResponse.json({ home, invitationId: result.invitationId, delivery: "sent" }, { headers });
      } catch {
        // Un envoi incertain ne doit pas créer un second lien.
        return NextResponse.json({ home, ...result, delivery: "unconfirmed" }, { headers });
      }
    }
    return NextResponse.json({ home, ...result }, { headers });
  } catch (error) {
    await db?.query("ROLLBACK").catch(() => undefined);
    if (error instanceof HouseholdError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "Foyer indisponible. Actualisez pour vérifier vos changements." }, { status: 500 });
  } finally {
    db?.release();
  }
}

export function GET() { return handle(); }
export function POST(request: Request) { return handle(request); }
