import Constants from "expo-constants";
import { Platform } from "react-native";
import * as SecureStore from "expo-secure-store";
import "./device-store"; // installe le stockage de l'appareil (liste de courses hors connexion)
import { clearOfflineShopping } from "./offline-shopping";

const TOKEN_KEY = "todocook-session-token";
const API_PORT = 3000;

/**
 * URL de l'API Next.js :
 * 1. EXPO_PUBLIC_API_URL si défini (voir mobile/.env.example) ;
 * 2. sinon, en développement, l'IP de la machine qui sert le bundle Expo (même réseau que le téléphone).
 */
function resolveApiBaseUrl(): string {
  const configured = process.env.EXPO_PUBLIC_API_URL;
  if (configured) return configured.replace(/\/$/, "");
  const host = Constants.expoConfig?.hostUri?.split(":")[0];
  if (__DEV__ && host) return `http://${host}:${API_PORT}`;
  throw new Error("EXPO_PUBLIC_API_URL n'est pas défini : impossible de joindre l'API.");
}

export const API_BASE_URL = resolveApiBaseUrl();

let sessionToken: string | null = null;
const unauthorizedListeners = new Set<() => void>();

export function apiUrl(path: string): string {
  return `${API_BASE_URL}${path}`;
}

// expo-secure-store n'existe pas sur le web : la cible web d'Expo (`npm run web`, développement
// uniquement) garde le token dans localStorage. Sur iOS / Android, il reste dans le trousseau sécurisé.
const tokenStore = Platform.OS === "web"
  ? {
      getItemAsync: async (key: string) => globalThis.localStorage?.getItem(key) ?? null,
      setItemAsync: async (key: string, value: string) => globalThis.localStorage?.setItem(key, value),
      deleteItemAsync: async (key: string) => globalThis.localStorage?.removeItem(key),
    }
  : SecureStore;

/** Charge le token enregistré sur l'appareil. À appeler au démarrage de l'application. */
export async function loadSession(): Promise<boolean> {
  sessionToken = await tokenStore.getItemAsync(TOKEN_KEY);
  return sessionToken !== null;
}

// La liste de courses gardée hors connexion (et ses coches en attente) appartient à la session :
// effacée à chaque connexion, déconnexion ou expiration, jamais montrée à un autre compte.
export async function saveSession(token: string): Promise<void> {
  sessionToken = token;
  await clearOfflineShopping();
  await tokenStore.setItemAsync(TOKEN_KEY, token);
}

export async function clearSession(): Promise<void> {
  sessionToken = null;
  await clearOfflineShopping();
  await tokenStore.deleteItemAsync(TOKEN_KEY);
}

export function hasSession(): boolean {
  return sessionToken !== null;
}

/** Notifié quand l'API répond 401 (session expirée ou révoquée). */
export function onUnauthorized(listener: () => void): () => void {
  unauthorizedListeners.add(listener);
  return () => unauthorizedListeners.delete(listener);
}

export function getHeaders(additionalHeaders?: Record<string, string>): Record<string, string> {
  return {
    "Content-Type": "application/json",
    "X-Client": "mobile",
    ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}),
    ...additionalHeaders,
  };
}

/** fetch authentifié : ajoute le token de session et gère l'expiration. */
export async function apiRequest(url: string, options: RequestInit = {}): Promise<Response> {
  // Sans session, inutile d'interroger l'API : l'écran de connexion va s'afficher.
  if (!sessionToken) {
    return new Response(JSON.stringify({ error: "Non authentifié" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }
  const res = await fetch(url, {
    ...options,
    headers: getHeaders(options.headers as Record<string, string> | undefined),
  });
  if (res.status === 401 && sessionToken) {
    await clearSession();
    unauthorizedListeners.forEach((listener) => listener());
  }
  return res;
}

export async function apiFetch(path: string, options?: RequestInit) {
  const res = await apiRequest(apiUrl(path), options);
  if (!res.ok) {
    throw new Error(`API error: ${res.status} ${res.statusText}`);
  }
  return res.json();
}

/** Connexion : le serveur renvoie un token opaque, stocké dans le trousseau sécurisé de l'appareil. */
export async function login(email: string, password: string): Promise<void> {
  const res = await fetch(apiUrl("/api/auth/login"), {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Client": "mobile" },
    body: JSON.stringify({ email, password }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.token) {
    throw new Error(data.error || "Connexion impossible");
  }
  await saveSession(data.token);
}

export interface RegisterInput {
  first_name: string;
  last_name: string;
  email: string;
  password: string;
}

/**
 * Inscription : même route que le site ; le serveur ouvre directement une session mobile
 * et renvoie son token. Les erreurs de validation (email déjà utilisé…) sont renvoyées telles quelles.
 */
export async function register(input: RegisterInput): Promise<void> {
  const res = await fetch(apiUrl("/api/auth/register"), {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Client": "mobile" },
    body: JSON.stringify(input),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.token) {
    const first = data.errors?.[0];
    throw new RegisterError(first?.message || data.error || "Inscription impossible", first?.field);
  }
  await saveSession(data.token);
}

/** Erreur d'inscription, avec le champ concerné quand le serveur le précise (ex. « email »). */
export class RegisterError extends Error {
  constructor(message: string, readonly field?: string) {
    super(message);
    this.name = "RegisterError";
  }
}

export async function logout(): Promise<void> {
  try {
    await apiRequest(apiUrl("/api/auth/logout"), { method: "POST" });
  } finally {
    await clearSession();
  }
}
