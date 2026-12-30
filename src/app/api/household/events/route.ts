import { currentToken, hashToken } from "@/lib/auth";
import { query } from "@/lib/db";
import type { KitchenTopic } from "@/lib/kitchen-events";
import { ListenUnavailable, subscribe } from "@/lib/kitchen-listener";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
// Vercel arrête la fonction à cette durée : le flux propose un relais (« rotate ») avant,
// l'appareil ouvre le suivant et ne ferme celui-ci qu'une fois le nouveau prêt, sans trou ni rechargement.
export const maxDuration = 300;
const ROTATE_GRACE = 15000;
const rotateAfter = () => Math.max(1, Number(process.env.KITCHEN_STREAM_SECONDS) || 240) * 1000;

async function scope(hash: string) {
  const result = await query<{ user_id: number; household_id: number }>(
    `SELECT m.user_id, m.household_id FROM sessions s JOIN household_members m ON m.user_id=s.user_id
     WHERE s.token_hash=$1 AND s.expires_at>now()`, [hash]);
  return result.rows[0];
}

export async function GET(request: Request) {
  const token = await currentToken();
  if (!token) return new Response(null, { status: 401 });
  const hash = hashToken(token);
  const initial = await scope(hash);
  if (!initial) return new Response(null, { status: 401 });

  let close = () => {};
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder();
      const pending = new Set<KitchenTopic>();
      let closed = false;
      let checking = false;
      let ready = false;
      let unsubscribe: (() => void) | undefined;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let rotation: ReturnType<typeof setTimeout> | undefined;
      const send = (data: string) => {
        if (!closed) controller.enqueue(encoder.encode("data: " + data + "\n\n"));
      };
      const heartbeat = setInterval(() => void flush(), 20000);
      close = () => {
        if (closed) return;
        closed = true;
        clearInterval(heartbeat);
        clearTimeout(timer);
        clearTimeout(rotation);
        request.signal.removeEventListener("abort", close);
        unsubscribe?.();
        try { controller.close(); } catch { /* lecture déjà annulée */ }
      };

      // Relire les droits avant chaque lot, y compris au retour d'un LISTEN interrompu.
      async function flush() {
        if (closed || checking || !unsubscribe) return;
        checking = true;
        const batch = [...pending];
        pending.clear();
        try {
          const now = await scope(hash);
          if (closed) return;
          if (!now || now.user_id !== initial.user_id || now.household_id !== initial.household_id) {
            send("reset");
            close();
          } else if (!ready) {
            send("ready " + now.user_id + " " + now.household_id);
            ready = true;
          } else {
            send(batch.join(" ") || "ping");
          }
        } catch {
          close();
        } finally {
          checking = false;
          if (!closed && pending.size) schedule();
        }
      }
      function schedule() {
        if (!timer) timer = setTimeout(() => { timer = undefined; void flush(); }, 80);
      }
      request.signal.addEventListener("abort", close, { once: true });
      if (request.signal.aborted) { close(); return; }
      void subscribe({
        home: initial.household_id,
        notify(topic) { pending.add(topic); schedule(); },
        disconnect: close,
      }).then(release => {
        if (closed) { release(); return; }
        unsubscribe = release;
        void flush();
        rotation = setTimeout(() => {
          send("rotate");
          rotation = setTimeout(close, ROTATE_GRACE);
        }, rotateAfter());
      }).catch((error) => {
        // Sans LISTEN fonctionnel, l'appareil relit les données à intervalle régulier.
        if (error instanceof ListenUnavailable) send("poll");
        close();
      });
    },
    cancel() { close(); },
  });

  return new Response(stream, { headers: {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "private, no-store, no-transform",
    "X-Accel-Buffering": "no",
  } });
}
