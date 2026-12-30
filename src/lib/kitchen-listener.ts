import { Client } from "pg";
import { databaseUrl } from "./db";
import { isKitchenTopic, type KitchenTopic } from "./kitchen-events";

interface Subscriber {
  home: number;
  notify: (topic: KitchenTopic) => void;
  disconnect: () => void;
}

// Un seul LISTEN par processus, indépendant du pool des requêtes courtes.
// Une déconnexion du serveur PostgreSQL ferme les flux pour forcer une resynchronisation.
function connect() {
  const client = new Client({
    connectionString: process.env.DATABASE_LISTEN_URL || databaseUrl(),
    connectionTimeoutMillis: 5000,
    keepAlive: true,
  });
  const subscribers = new Set<Subscriber>();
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
    if (!isKitchenTopic(topic)) return;
    for (const sub of subscribers) if (sub.home === Number(home)) sub.notify(topic);
  });
  const ready = client.connect().then(() => client.query("LISTEN todocook_changes"));
  return { client, subscribers, ready, stop };
}

let shared: ReturnType<typeof connect> | undefined;

export async function subscribe(sub: Subscriber) {
  const listener = shared ??= connect();
  listener.subscribers.add(sub);
  try {
    await listener.ready;
  } catch (error) {
    listener.stop();
    throw error;
  }
  return () => {
    listener.subscribers.delete(sub);
    if (!listener.subscribers.size) listener.stop();
  };
}
