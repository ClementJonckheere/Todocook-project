"use client";

import Link from "next/link";
import { GoalSelect } from "@/components/GoalSelect";
import { AccountSettings } from "@/components/AccountSettings";
import { GOAL_LABELS, goalIssue, type NutritionGoal } from "@/lib/nutrition";
import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import {
  Users, Wallet, Smartphone, ChevronRight, User, TrendingUp, Plus, Save, ChevronDown, ChevronUp,
  Flame, Beef, Wheat, Droplet, Moon, Sun, Download, Upload, LogOut,
  Calculator, RefreshCw, BookOpen,
} from "lucide-react";
import { apiUrl } from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";
import { format } from "date-fns";
import { useTheme } from "@/contexts/ThemeContext";
import {
  ACTIVITY_LEVELS,
  SPORT_TYPES,
  calculateNutrition,
  getSportTypeLabel,
  getActivityLevelLabel,
  type Gender,
  type ActivityLevel,
  type SportType,
} from "@/lib/nutrition";
import { withTimeout } from "@/lib/abort";

interface UserData {
  id: number;
  email: string;
  first_name: string;
  last_name: string;
  age: number | null;
  weight: number | null;
  height: number | null;
  gender: string | null;
  activity_level: string | null;
  sport_type: string | null;
  nutrition_goal: NutritionGoal;
  daily_calorie_goal: number;
  daily_protein_goal: number;
  daily_carbs_goal: number;
  daily_fat_goal: number;
}

interface DailyLog {
  id: number;
  date: string;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
}

export default function ProfilePage() {
  const router = useRouter();
  const { theme, toggleTheme } = useTheme();
  const [user, setUser] = useState<UserData | null>(null);
  const [logs, setLogs] = useState<DailyLog[]>([]);
  const [saveError, setSaveError] = useState("");
  const [editing, setEditing] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const [form, setForm] = useState<Partial<UserData>>({});
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const [importing, setImporting] = useState(false);
  const [recalculating, setRecalculating] = useState(false);

  const { logout } = useAuth();
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState(false);
  const [profileError, setProfileError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [history, setHistory] = useState<"loading" | "ready" | "error">("loading");
  const [historyAttempt, setHistoryAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const signal = withTimeout(controller.signal, 12000);
    fetch(apiUrl("/api/users"), { signal }).then(async res => {
      if (!res.ok) throw new Error();
      const data = await res.json();
      if (!data?.id || !data.email) throw new Error();
      if (controller.signal.aborted) return;
      setUser(data);
      setForm(data);
    }).catch(() => { if (!controller.signal.aborted) setProfileError(true); });
    return () => controller.abort();
  }, [attempt]);

  // Un historique indisponible ne doit pas bloquer le profil ou la déconnexion.
  useEffect(() => {
    const controller = new AbortController();
    const signal = withTimeout(controller.signal, 12000);
    fetch(apiUrl(`/api/daily-logs?days=30&end=${format(new Date(), "yyyy-MM-dd")}`), { signal })
      .then(async res => {
        if (!res.ok) throw new Error();
        const data = await res.json();
        if (!Array.isArray(data)) throw new Error();
        if (controller.signal.aborted) return;
        setLogs(data);
        setHistory("ready");
      }).catch(() => { if (!controller.signal.aborted) setHistory("error"); });
    return () => controller.abort();
  }, [historyAttempt]);

  const canRecalculate = form.age && form.weight && form.height && form.gender && form.activity_level;

  const issue = goalIssue(form.nutrition_goal ?? "maintien", Number(form.age), Number(form.weight), Number(form.height));
  const recalculateGoals = (goal = form.nutrition_goal ?? "maintien") => {
    if (!canRecalculate || goalIssue(goal, Number(form.age), Number(form.weight), Number(form.height))) {
      setForm({ ...form, nutrition_goal: goal });
      return;
    }

    setRecalculating(true);
    const result = calculateNutrition({
      age: Number(form.age),
      weight: Number(form.weight),
      height: Number(form.height),
      gender: form.gender as Gender,
      activityLevel: form.activity_level as ActivityLevel,
      goal,
      sportType: (form.sport_type as SportType) || "aucun",
    });

    setForm({
      ...form,
      nutrition_goal: goal,
      daily_calorie_goal: result.dailyCalories,
      daily_protein_goal: result.dailyProtein,
      daily_carbs_goal: result.dailyCarbs,
      daily_fat_goal: result.dailyFat,
    });

    setTimeout(() => setRecalculating(false), 500);
  };

  const saveProfile = async () => {
    setSaveError("");
    try {
      const res = await fetch(apiUrl("/api/users"), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || data.errors?.[0]?.message || "Vérifiez les informations du profil.");
      setUser(data);
      setForm(data);
      setEditing(false);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "Enregistrement impossible.");
    }
  };

  const handleExport = async () => {
    setExporting(true);
    setExportError("");
    try {
      const res = await fetch(apiUrl("/api/export?type=all"));
      const data = await res.json().catch(() => null);
      // Fichier créé seulement pour un export réussi et complet : jamais un fichier qui ne contient qu'une erreur
      if (!res.ok || !data || typeof data !== "object" || !("exported_at" in data)) {
        throw new Error((data && typeof data === "object" && "error" in data && String(data.error)) || "L’export n’a pas abouti.");
      }
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `todocook-export-${new Date().toISOString().split("T")[0]}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      const network = error instanceof TypeError;
      setExportError(`${network ? "Connexion interrompue" : error instanceof Error ? error.message : "L’export n’a pas abouti."} : aucun fichier n’a été créé.`);
    }
    setExporting(false);
  };

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImporting(true);
    try {
      const text = await file.text();
      let data: unknown;
      try {
        data = JSON.parse(text);
      } catch {
        alert("Ce fichier n'est pas un export TodoCook valide (JSON illisible).");
        return;
      }
      const send = async (homonyms?: "copy") => {
        const res = await fetch(apiUrl("/api/import"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(homonyms && data && typeof data === "object" ? { ...data, homonyms } : data),
        });
        return { ok: res.ok, result: await res.json().catch(() => ({})) };
      };
      let { ok, result } = await send();
      if (!ok) {
        alert(result.error || "Erreur lors de l'import");
        return;
      }
      // Recettes du fichier portant le nom d'une recette personnelle : laissées intactes, copie au choix
      if (result.homonyms?.length) {
        const copy = confirm(
          `Vous avez déjà une recette personnelle nommée : ${result.homonyms.join(", ")}.\n` +
          "Elle n'a pas été modifiée. Importer aussi la version du fichier, sous le nom « … (importée) » ?"
        );
        if (copy) {
          const first = result;
          ({ ok, result } = await send("copy"));
          if (!ok) {
            alert(result.error || "Erreur lors de l'import");
            return;
          }
          // Le second passage revoit les recettes du premier, désormais « déjà présentes » : on ne les compte qu'une fois
          result.skipped = Math.max(0, (result.skipped ?? 0) - first.imported - first.completed);
          result.imported += first.imported;
          result.completed += first.completed;
        }
      }
      const lines = [`Import terminé : ${result.imported} recette(s) importée(s).`];
      if (result.completed) lines.push(`${result.completed} recette(s) déjà présente(s) complétée(s) avec des ingrédients désormais au catalogue.`);
      if (result.skipped) lines.push(`${result.skipped} recette(s) déjà présente(s), inchangée(s).`);
      if (result.homonyms?.length) lines.push(`Recette(s) personnelle(s) du même nom, laissée(s) intacte(s) : ${result.homonyms.join(", ")}.`);
      if (result.unmatched_ingredients?.length) {
        lines.push(`Ingrédients absents du catalogue (non rattachés) : ${result.unmatched_ingredients.join(", ")}.`);
      }
      alert(lines.join("\n"));
    } catch {
      alert("Erreur lors de l'import");
    } finally {
      setImporting(false);
      e.target.value = "";
    }
  };

  const handleLogout = async () => {
    if (loggingOut) return;
    setLogoutError(false);
    setLoggingOut(true);
    try {
      await logout();
    } catch {
      setLoggingOut(false);
      setLogoutError(true);
    }
  };

  const signOut = (
    <div>
      {logoutError && <p role="alert" className="mb-2 text-red-700 dark:text-red-300">Déconnexion non confirmée. Vérifiez votre connexion et réessayez.</p>}
      <button onClick={handleLogout} disabled={loggingOut}
        className="w-full bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400 py-3 rounded-xl font-medium flex items-center justify-center gap-2 border border-red-200 dark:border-red-800">
        <LogOut size={18} /> {loggingOut ? "Déconnexion…" : "Se déconnecter"}
      </button>
    </div>
  );

  const avgCalories = logs.length ? Math.round(logs.reduce((s, l) => s + l.calories, 0) / logs.length) : 0;
  const avgProtein = logs.length ? Math.round(logs.reduce((s, l) => s + l.protein, 0) / logs.length) : 0;
  const avgCarbs = logs.length ? Math.round(logs.reduce((s, l) => s + l.carbs, 0) / logs.length) : 0;
  const avgFat = logs.length ? Math.round(logs.reduce((s, l) => s + l.fat, 0) / logs.length) : 0;

  if (profileError) {
    return (
      <div className="min-h-screen flex flex-col justify-center gap-5 p-6 text-center">
        <p role="alert">Impossible de charger votre profil.</p>
        <button className="rounded-xl bg-primary-600 py-3 text-white" onClick={() => {
          setProfileError(false);
          setAttempt(n => n + 1);
        }}>Réessayer</button>
        {signOut}
      </div>
    );
  }

  if (!user) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <div className="animate-pulse text-gray-400 dark:text-gray-500">Chargement...</div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900 pb-24">
      {/* Header */}
      <div className="bg-primary-600 dark:bg-primary-800 px-4 pt-12 pb-8">
        <div className="flex items-center gap-4">
          <div className="w-16 h-16 bg-white/20 rounded-full flex items-center justify-center">
            <User size={32} className="text-white" />
          </div>
          <div className="min-w-0 flex-1 break-words">
            <h1 className="text-xl font-bold text-white">{user.first_name} {user.last_name}</h1>
            <p className="text-primary-200 text-sm">{user.email}</p>
          </div>
          <button aria-label="Changer de thème" onClick={toggleTheme} className="p-2 bg-white/20 rounded-full">
            {theme === "dark" ? <Sun size={20} className="text-white" /> : <Moon size={20} className="text-white" />}
          </button>
        </div>
      </div>

      <nav aria-label="Paramètres" className="mx-4 -mt-4 mb-8 rounded-2xl bg-white p-4 shadow-sm dark:bg-gray-800">
        <h2 className="mb-1 font-display text-lg font-bold dark:text-white">Paramètres</h2>
        {[
          {href:"/foyer",label:"Mon foyer",hint:"Inviter un proche et gérer le partage",icon:Users},
          {href:"/budget",label:"Budget du foyer",hint:"Dépenses, objectifs et prix",icon:Wallet},
          {href:"/progression",label:"Ma progression",hint:"Mon suivi personnel",icon:TrendingUp},
          {href:"/installer",label:"Installer ou partager TodoCook",hint:"iPhone et Android",icon:Smartphone},
        ].map(({href,label,hint,icon:Icon})=>(
          <Link key={href} href={href} className="flex min-h-14 items-center gap-3 border-b border-gray-100 py-3 last:border-0 dark:border-gray-700">
            <Icon size={20} aria-hidden className="shrink-0 text-primary-700 dark:text-primary-300"/>
            <span className="flex-1"><strong className="block text-sm dark:text-white">{label}</strong>
              <span className="block text-xs text-gray-600 dark:text-gray-300">{hint}</span>
            </span>
            <ChevronRight size={17} aria-hidden className="shrink-0 text-gray-500"/>
          </Link>
        ))}
      </nav>
      <div className="px-4 -mt-4">
        <div className="bg-white dark:bg-gray-800 rounded-xl shadow-sm p-4">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-bold text-gray-900 dark:text-white">Informations personnelles</h2>
            <button onClick={() => setShowDetails(!showDetails)} className="text-gray-400">
              {showDetails ? <ChevronUp size={20} /> : <ChevronDown size={20} />}
            </button>
          </div>

          {showDetails && (
            <div className="space-y-3">
              {editing ? (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs text-gray-500 dark:text-gray-400">Prénom</label>
                      <input type="text" value={form.first_name || ""} onChange={(e) => setForm({ ...form, first_name: e.target.value })}
                        className="w-full border dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg px-3 py-2 text-sm" />
                    </div>
                    <div>
                      <label className="text-xs text-gray-500 dark:text-gray-400">Nom</label>
                      <input type="text" value={form.last_name || ""} onChange={(e) => setForm({ ...form, last_name: e.target.value })}
                        className="w-full border dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg px-3 py-2 text-sm" />
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-3">
                    <div>
                      <label className="text-xs text-gray-500 dark:text-gray-400">Âge</label>
                      <input type="number" value={form.age || ""} onChange={(e) => setForm({ ...form, age: parseInt(e.target.value) || null })}
                        className="w-full border dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg px-3 py-2 text-sm" />
                    </div>
                    <div>
                      <label className="text-xs text-gray-500 dark:text-gray-400">Poids (kg)</label>
                      <input type="number" value={form.weight || ""} onChange={(e) => setForm({ ...form, weight: parseFloat(e.target.value) || null })}
                        className="w-full border dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg px-3 py-2 text-sm" />
                    </div>
                    <div>
                      <label className="text-xs text-gray-500 dark:text-gray-400">Taille (cm)</label>
                      <input type="number" value={form.height || ""} onChange={(e) => setForm({ ...form, height: parseFloat(e.target.value) || null })}
                        className="w-full border dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg px-3 py-2 text-sm" />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs text-gray-500 dark:text-gray-400">Genre</label>
                      <select value={form.gender || ""} onChange={(e) => setForm({ ...form, gender: e.target.value })}
                        className="w-full border dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg px-3 py-2 text-sm">
                        <option value="">-</option>
                        <option value="homme">Homme</option>
                        <option value="femme">Femme</option>
                      </select>
                    </div>
                    <div>
                      <label className="text-xs text-gray-500 dark:text-gray-400">Activité</label>
                      <select value={form.activity_level || ""} onChange={(e) => setForm({ ...form, activity_level: e.target.value })}
                        className="w-full border dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg px-3 py-2 text-sm">
                        <option value="">-</option>
                        {ACTIVITY_LEVELS.map((level) => (
                          <option key={level.value} value={level.value}>{level.label}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="text-xs text-gray-500 dark:text-gray-400">Sport pratiqué</label>
                    <select value={form.sport_type || "aucun"} onChange={(e) => setForm({ ...form, sport_type: e.target.value })}
                      className="w-full border dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg px-3 py-2 text-sm">
                      {SPORT_TYPES.map((sport) => (
                        <option key={sport.value} value={sport.value}>{sport.label}</option>
                      ))}
                    </select>
                  </div>

                  <GoalSelect value={form.nutrition_goal ?? "maintien"} onChange={recalculateGoals} />
                  {issue && <p role="status">{issue}</p>}
                  {/* Nutritional Goals Section */}
                  <div className="border-t dark:border-gray-700 pt-3 mt-3">
                    <div className="flex items-center justify-between mb-2">
                      <p className="text-xs font-medium text-gray-600 dark:text-gray-300">Objectifs journaliers</p>
                      <button
                        type="button"
                        onClick={() => recalculateGoals()}
                        disabled={!canRecalculate || recalculating}
                        className="flex items-center gap-1 text-xs text-primary-600 dark:text-primary-400 hover:text-primary-700 disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        <RefreshCw size={12} className={recalculating ? "animate-spin" : ""} />
                        Recalculer
                      </button>
                    </div>
                    {canRecalculate && (
                      <p className="text-[10px] text-gray-400 mb-2">
                        Basé sur vos infos : formule Mifflin-St Jeor
                      </p>
                    )}
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="text-xs text-gray-500 dark:text-gray-400">Calories (kcal)</label>
                        <input type="number" value={form.daily_calorie_goal || ""} onChange={(e) => setForm({ ...form, daily_calorie_goal: parseInt(e.target.value) || 2000 })}
                          className="w-full border dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg px-3 py-2 text-sm" />
                      </div>
                      <div>
                        <label className="text-xs text-gray-500 dark:text-gray-400">Protéines (g)</label>
                        <input type="number" value={form.daily_protein_goal || ""} onChange={(e) => setForm({ ...form, daily_protein_goal: parseFloat(e.target.value) || 50 })}
                          className="w-full border dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg px-3 py-2 text-sm" />
                      </div>
                      <div>
                        <label className="text-xs text-gray-500 dark:text-gray-400">Glucides (g)</label>
                        <input type="number" value={form.daily_carbs_goal || ""} onChange={(e) => setForm({ ...form, daily_carbs_goal: parseFloat(e.target.value) || 250 })}
                          className="w-full border dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg px-3 py-2 text-sm" />
                      </div>
                      <div>
                        <label className="text-xs text-gray-500 dark:text-gray-400">Lipides (g)</label>
                        <input type="number" value={form.daily_fat_goal || ""} onChange={(e) => setForm({ ...form, daily_fat_goal: parseFloat(e.target.value) || 70 })}
                          className="w-full border dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg px-3 py-2 text-sm" />
                      </div>
                    </div>
                  </div>
                  {saveError && <p role="alert">{saveError}</p>}
                  <button disabled={Boolean(issue)} onClick={saveProfile}
                    className="w-full bg-primary-500 text-white py-2 rounded-lg text-sm font-medium flex items-center justify-center gap-2">
                    <Save size={16} /> Enregistrer
                  </button>
                </>
              ) : (
                <>
                  <p className="font-medium">{GOAL_LABELS[user.nutrition_goal ?? "maintien"]}</p>
                  <div className="grid grid-cols-3 gap-3 text-center">
                    <div className="bg-gray-50 dark:bg-gray-700 rounded-lg p-2">
                      <p className="text-lg font-bold text-gray-900 dark:text-white">{user.age || "-"}</p>
                      <p className="text-xs text-gray-500 dark:text-gray-400">ans</p>
                    </div>
                    <div className="bg-gray-50 dark:bg-gray-700 rounded-lg p-2">
                      <p className="text-lg font-bold text-gray-900 dark:text-white">{user.weight || "-"}</p>
                      <p className="text-xs text-gray-500 dark:text-gray-400">kg</p>
                    </div>
                    <div className="bg-gray-50 dark:bg-gray-700 rounded-lg p-2">
                      <p className="text-lg font-bold text-gray-900 dark:text-white">{user.height || "-"}</p>
                      <p className="text-xs text-gray-500 dark:text-gray-400">cm</p>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3 text-sm">
                    <div><span className="text-gray-500 dark:text-gray-400">Genre : </span><span className="font-medium capitalize dark:text-white">{user.gender || "-"}</span></div>
                    <div><span className="text-gray-500 dark:text-gray-400">Activité : </span><span className="font-medium capitalize dark:text-white">{user.activity_level ? getActivityLevelLabel(user.activity_level as ActivityLevel).split(" (")[0] : "-"}</span></div>
                  </div>
                  {user.sport_type && user.sport_type !== "aucun" && (
                    <div className="text-sm">
                      <span className="text-gray-500 dark:text-gray-400">Sport : </span>
                      <span className="font-medium dark:text-white">{getSportTypeLabel(user.sport_type as SportType)}</span>
                    </div>
                  )}

                  {/* Display nutritional goals */}
                  <div className="border-t dark:border-gray-700 pt-3 mt-3">
                    <p className="text-xs font-medium text-gray-600 dark:text-gray-300 mb-2">Objectifs journaliers</p>
                    <div className="grid grid-cols-4 gap-2 text-center">
                      <div className="bg-orange-50 dark:bg-orange-900/20 rounded-lg p-2">
                        <p className="text-sm font-bold text-orange-600 dark:text-orange-400">{user.daily_calorie_goal}</p>
                        <p className="text-[10px] text-orange-400">kcal</p>
                      </div>
                      <div className="bg-red-50 dark:bg-red-900/20 rounded-lg p-2">
                        <p className="text-sm font-bold text-red-600 dark:text-red-400">{user.daily_protein_goal}g</p>
                        <p className="text-[10px] text-red-400">prot.</p>
                      </div>
                      <div className="bg-amber-50 dark:bg-amber-900/20 rounded-lg p-2">
                        <p className="text-sm font-bold text-amber-600 dark:text-amber-400">{user.daily_carbs_goal}g</p>
                        <p className="text-[10px] text-amber-400">gluc.</p>
                      </div>
                      <div className="bg-blue-50 dark:bg-blue-900/20 rounded-lg p-2">
                        <p className="text-sm font-bold text-blue-600 dark:text-blue-400">{user.daily_fat_goal}g</p>
                        <p className="text-[10px] text-blue-400">lip.</p>
                      </div>
                    </div>
                  </div>

                  <button onClick={() => setEditing(true)} className="w-full bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 py-2 rounded-lg text-sm font-medium">Modifier</button>
                </>
              )}
            </div>
          )}

          {!showDetails && (
            <div className="flex gap-3">
              <div className="flex-1 bg-gray-50 dark:bg-gray-700 rounded-lg p-2 text-center">
                <p className="font-bold dark:text-white">{user.age || "-"} <span className="text-xs font-normal text-gray-500 dark:text-gray-400">ans</span></p>
              </div>
              <div className="flex-1 bg-gray-50 dark:bg-gray-700 rounded-lg p-2 text-center">
                <p className="font-bold dark:text-white">{user.weight || "-"} <span className="text-xs font-normal text-gray-500 dark:text-gray-400">kg</span></p>
              </div>
              <div className="flex-1 bg-gray-50 dark:bg-gray-700 rounded-lg p-2 text-center">
                <p className="font-bold dark:text-white">{user.height || "-"} <span className="text-xs font-normal text-gray-500 dark:text-gray-400">cm</span></p>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Nutritional tracking */}
      <div className="px-4 mt-4">
        <div className="bg-white dark:bg-gray-800 rounded-xl shadow-sm p-4">
          <div className="flex items-center gap-2 mb-4">
            <TrendingUp size={20} className="text-primary-600 dark:text-primary-400" />
            <h2 className="font-bold text-gray-900 dark:text-white">Consommation confirmée sur 30 jours</h2>
          </div>
          {history === "loading" ? <p role="status">Chargement…</p> : history === "error" ? (
            <div role="alert">
              Historique indisponible.{" "}
              <button className="underline" onClick={() => {
                setHistory("loading");
                setHistoryAttempt(n => n + 1);
              }}>Réessayer</button>
            </div>
          ) : <>
          <div className="grid grid-cols-2 gap-3 mb-4">
            <div className="bg-orange-50 dark:bg-orange-900/20 rounded-lg p-3 flex items-center gap-3">
              <Flame size={20} className="text-orange-500" />
              <div><p className="text-lg font-bold text-orange-600 dark:text-orange-400">{avgCalories}</p><p className="text-xs text-orange-400">kcal / jour</p></div>
            </div>
            <div className="bg-red-50 dark:bg-red-900/20 rounded-lg p-3 flex items-center gap-3">
              <Beef size={20} className="text-red-500" />
              <div><p className="text-lg font-bold text-red-600 dark:text-red-400">{avgProtein}g</p><p className="text-xs text-red-400">protéines / jour</p></div>
            </div>
            <div className="bg-amber-50 dark:bg-amber-900/20 rounded-lg p-3 flex items-center gap-3">
              <Wheat size={20} className="text-amber-500" />
              <div><p className="text-lg font-bold text-amber-600 dark:text-amber-400">{avgCarbs}g</p><p className="text-xs text-amber-400">glucides / jour</p></div>
            </div>
            <div className="bg-blue-50 dark:bg-blue-900/20 rounded-lg p-3 flex items-center gap-3">
              <Droplet size={20} className="text-blue-500" />
              <div><p className="text-lg font-bold text-blue-600 dark:text-blue-400">{avgFat}g</p><p className="text-xs text-blue-400">lipides / jour</p></div>
            </div>
          </div>
          <div>
            <p className="text-xs text-gray-500 dark:text-gray-400 mb-2">Calories des 14 derniers jours</p>
            <div className="flex items-end gap-1 h-24">
              {logs.slice(0, 14).reverse().map((log, i) => {
                const maxCal = (user?.daily_calorie_goal || 2000) * 1.2;
                const height = Math.min((log.calories / maxCal) * 100, 100);
                const isOver = log.calories > (user?.daily_calorie_goal || 2000);
                return (
                  <div key={i} className="flex-1 flex flex-col items-center">
                    <div className={`w-full rounded-t ${isOver ? "bg-red-400" : "bg-primary-400"}`} style={{ height: `${height}%` }} />
                  </div>
                );
              })}
            </div>
            <div className="flex justify-between mt-1">
              <span className="text-[9px] text-gray-400">il y a 14j</span>
              <span className="text-[9px] text-gray-400">aujourd&apos;hui</span>
            </div>
          </div>
          </>}
        </div>
      </div>

      {/* Actions */}
      <div className="px-4 mt-4 space-y-3">
        <button onClick={() => router.push("/creation-recette")}
          className="w-full bg-primary-500 text-white py-4 rounded-xl font-medium flex items-center justify-center gap-2 shadow-lg shadow-primary-500/20 hover:bg-primary-600 transition-colors">
          <Plus size={20} /> Créer une recette
        </button>

        <button onClick={() => router.push("/mes-recettes")}
          className="w-full bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 py-3 rounded-xl font-medium flex items-center justify-center gap-2 text-sm">
          <BookOpen size={16} /> Mes recettes
        </button>

        <div className="grid grid-cols-2 gap-3">
          <button onClick={handleExport} disabled={exporting}
            className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 py-3 rounded-xl font-medium flex items-center justify-center gap-2 text-sm">
            <Download size={16} /> {exporting ? "Export..." : "Exporter"}
          </button>
          <label className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 py-3 rounded-xl font-medium flex items-center justify-center gap-2 text-sm cursor-pointer">
            <Upload size={16} /> {importing ? "Import..." : "Importer"}
            <input type="file" accept=".json" onChange={handleImport} className="hidden" />
          </label>
        </div>
        {exportError && (
          <div role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-800 dark:bg-red-900/20 dark:text-red-300">
            <span>{exportError}</span>
            <button type="button" onClick={handleExport} disabled={exporting} className="shrink-0 rounded-full bg-white px-3.5 py-1.5 font-semibold text-red-700 disabled:opacity-60 dark:bg-gray-900 dark:text-red-300">
              Réessayer
            </button>
          </div>
        )}

        {user && <AccountSettings email={user.email} onEmailChanged={(email) => setUser({ ...user, email })} />}

        {signOut}
      </div>
    </div>
  );
}
