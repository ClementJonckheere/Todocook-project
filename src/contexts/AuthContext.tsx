"use client";

import { useKitchenSync } from "@/lib/use-kitchen-sync";

import { createContext, useContext, useState, useEffect, useCallback, useRef, ReactNode } from "react";
import { apiUrl } from "@/lib/api";
import { isPublicPage } from "@/lib/public-pages";
import { clearOfflineShopping, scopeShopping } from "@/lib/offline-shopping";
import { timeoutSignal } from "@/lib/abort";

interface User {
  id: number;
  household_id: number;
  email: string;
  first_name: string;
  last_name: string;
  age: number | null;
  weight: number | null;
  height: number | null;
  gender: string | null;
  activity_level: string | null;
  sport_type: string | null;
  daily_calorie_goal: number;
  daily_protein_goal: number;
  daily_carbs_goal: number;
  daily_fat_goal: number;
}

interface RegisterData {
  email: string;
  password: string;
  first_name: string;
  last_name: string;
  age?: number;
  weight?: number;
  height?: number;
  gender?: string;
  activity_level?: string;
  sport_type?: string;
  nutrition_goal?: import("@/lib/nutrition").NutritionGoal;
}

interface AuthContextType {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<{ success: boolean; error?: string }>;
  register: (data: RegisterData) => Promise<{ success: boolean; error?: string }>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | null>(null);

/** Utilisateur de la session courante (null si aucune session valide ou en cas d'erreur réseau). */
async function fetchSession(): Promise<{ user: User | null; status: number }> {
  try {
    const res = await fetch(apiUrl("/api/auth/me"), { cache: "no-store", signal: timeoutSignal(12000) });
    return { user: res.ok ? await res.json() : null, status: res.status };
  } catch {
    return { user: null, status: 0 };
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  const generation = useRef(0);
  const invalidateRequests = useCallback(() => { generation.current++; }, []);
  const [unavailable, setUnavailable] = useState(false);
  useKitchenSync(user?.id, user?.household_id);

  // Applique la réponse de /api/auth/me ; session expirée ou révoquée (l'API a effacé le cookie) :
  // retour à la connexion, sauf sur les pages publiques
  const applySession = useCallback((session: { user: User | null; status: number }) => {
    if (session.user) scopeShopping(session.user.id, session.user.household_id);
    setLoading(false);
    // Aucun utilisateur : 200 avec null (ou 401 d'un serveur plus ancien) ; une erreur réseau ou serveur ne déconnecte pas
    const signedOut = session.status === 401 || (session.status === 200 && session.user === null);
    setUnavailable(!session.user && !signedOut);
    if (session.user || signedOut) setUser(session.user);
    // La liste de courses gardée hors connexion appartient à la session qui se termine
    if (signedOut) clearOfflineShopping();
    if (signedOut && !isPublicPage(window.location.pathname)) window.location.replace("/login");
  }, []);

  const refreshUser = useCallback(async () => {
    const request = ++generation.current;
    const session = await fetchSession();
    if (request === generation.current) applySession(session);
  }, [applySession]);

  useEffect(() => {
    void refreshUser();
    return invalidateRequests;
  }, [invalidateRequests, refreshUser]);

  // Une ouverture hors connexion ne fournit pas encore les identifiants du flux.
  // Réessayer aussi si le réseau revient avant que le serveur soit disponible.
  useEffect(() => {
    if (!unavailable) return;
    let delay = 2000;
    let timer: ReturnType<typeof setTimeout>;
    let active = true;
    const schedule = () => {
      clearTimeout(timer);
      if (active && navigator.onLine && !document.hidden) timer = setTimeout(recover, delay);
    };
    async function recover() {
      clearTimeout(timer);
      if (!navigator.onLine || document.hidden) return;
      await refreshUser();
      delay = Math.min(30000, delay * 2);
      schedule();
    }
    schedule();
    window.addEventListener("online", recover);
    document.addEventListener("visibilitychange", recover);
    return () => {
      active = false;
      clearTimeout(timer);
      window.removeEventListener("online", recover);
      document.removeEventListener("visibilitychange", recover);
    };
  }, [unavailable, refreshUser]);

  const login = async (email: string, password: string) => {
    try {
      const res = await fetch(apiUrl("/api/auth/login"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      if (res.ok) {
        clearOfflineShopping();
        await refreshUser();
        return { success: true };
      }
      const data = await res.json();
      return { success: false, error: data.error || "Erreur de connexion" };
    } catch {
      return { success: false, error: "Erreur réseau" };
    }
  };

  const register = async (data: { email: string; password: string; first_name: string; last_name: string }) => {
    try {
      const res = await fetch(apiUrl("/api/auth/register"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      if (res.ok) {
        clearOfflineShopping();
        await refreshUser();
        return { success: true };
      }
      const result = await res.json();
      const errorMsg = result.errors?.[0]?.message || result.error || "Erreur lors de l'inscription";
      return { success: false, error: errorMsg };
    } catch {
      return { success: false, error: "Erreur réseau" };
    }
  };

  const logout = async () => {
    const res = await fetch(apiUrl("/api/auth/logout"), {
      method: "POST", signal: timeoutSignal(12000),
    });
    if (!res.ok || (await res.json())?.success !== true) throw new Error("Déconnexion non confirmée");
    // Invalider les lectures en vol et quitter aussi le cache de navigation Next.
    invalidateRequests();
    setUnavailable(false);
    setUser(null);
    clearOfflineShopping();
    window.location.replace("/login");
  };

  return (
    <AuthContext.Provider value={{ user, loading, login, register, logout, refreshUser }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
