import { randomUUID } from "crypto";
import { Client } from "pg";
import { databaseUrl, query } from "./db";
import { isKitchenTopic, type KitchenTopic } from "./kitchen-events";

interface Subscriber {
  home: number;
  notify: (topic: KitchenTopic) => void;
  disconnect: () => void;
}

/** LISTEN ne reçoit rien (pool par transaction, autre base) : les appareils passent en relecture périodique. */
export class ListenUnavailable extends Error {}

const PROBE_TIMEOUT = 5000;
let warned = false;

// Un seul LISTEN par processus, indépendant du pool des requêtes courtes.
// Une déconnexion du serveur PostgreSQL ferme les flux pour forcer une resynchronisation.
function connect() {
  const client = new Client({
    connectionString: process.env.DATABASE_LISTEN_URL || databaseUrl(),
    connectionTimeoutMillis: 5000,
    keepAlive: true,
  });
  const subscribers = new Set<Subscriber>();
  const probes = new Map<string, () => void>();
  const stop = () => {
    if (shared?.client !== client) return;
    shared = undefined;
    for (const sub of subscribers) sub.disconnect();
    subscribers.clear();
    void client.end().catch(() => undefined);
  };
  client.on("error", stop);
  client.on("end", stop);
  client.on("notification", ({ channel, payload }) => {
    if (channel !== "todocook_changes" || !payload) return;
    const [home, topic] = payload.split(":");
    if (home === "probe") { probes.get(topic)?.(); return; }
    if (!isKitchenTopic(topic)) return;
    for (const sub of subscribers) if (sub.home === Number(home)) sub.notify(topic);
  });
  // Les écritures notifient par le pool : vérifier qu'un NOTIFY envoyé par ce chemin arrive bien ici.
  const ready = client.connect()
    .then(() => client.query("LISTEN todocook_changes"))
    .then(async () => {
      const id = randomUUID();
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await new Promise<void>((resolve, reject) => {
          probes.set(id, resolve);
          timer = setTimeout(() => reject(new ListenUnavailable("LISTEN ne reçoit pas les NOTIFY de DATABASE_URL")), PROBE_TIMEOUT);
          query("SELECT pg_notify('todocook_changes', $1)", ["probe:" + id]).catch(reject);
        });
      } catch (error) {
        if (error instanceof ListenUnavailable && !warned) {
          warned = true;
          console.error("Synchronisation du foyer : LISTEN ne reçoit aucun NOTIFY. Définir DATABASE_LISTEN_URL "
            + "(connexion directe ou pool par session vers la même base). Les appareils relisent les données toutes les minutes.");
        }
        throw error;
      } finally {
        clearTimeout(timer);
        probes.delete(id);
      }
    });
  return { client, subscribers, ready, stop };
}

let shared: ReturnType<typeof connect> | undefined;

export async function subscribe(sub: Subscriber) {
  const listener = shared ??= connect();
  listener.subscribers.add(sub);
  try {
    await listener.ready;
  } catch (error) {
    // Chaque abonné en attente reçoit l'erreur (et peut prévenir son appareil) ; le dernier ferme la connexion.
    listener.subscribers.delete(sub);
    if (!listener.subscribers.size) listener.stop();
    throw error;
  }
  return () => {
    listener.subscribers.delete(sub);
    if (!listener.subscribers.size) listener.stop();
  };
}
