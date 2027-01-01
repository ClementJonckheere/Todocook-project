import { useState, useEffect } from "react";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  Alert,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { format } from "date-fns";
import { apiUrl, getHeaders, apiRequest, logout } from "../src/lib/api";
import { colors } from "../src/theme/colors";
import { AccountSettings } from "../src/components/AccountSettings";

interface User {
  id: number;
  first_name: string;
  last_name: string;
  email: string;
  age: number;
  weight: number;
  height: number;
  gender: string;
  activity_level: string;
  sport_type: string;
  daily_calorie_goal: number;
  daily_protein_goal: number;
  daily_carbs_goal: number;
  daily_fat_goal: number;
}

interface DailyLog {
  date: string;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
}

export default function ProfileScreen() {
  const router = useRouter();
  // Arrivée juste après la création du compte
  const { bienvenue } = useLocalSearchParams<{ bienvenue?: string }>();
  const [user, setUser] = useState<User | null>(null);
  const [logs, setLogs] = useState<DailyLog[]>([]);
  const [editing, setEditing] = useState(false);
  const [showInfo, setShowInfo] = useState(false);
  const [form, setForm] = useState({ age: "", weight: "", height: "", gender: "", activity_level: "", sport_type: "aucun" });
  const [recalculating, setRecalculating] = useState(false);
  const [todayCalories, setTodayCalories] = useState(0);

  useEffect(() => {
    loadData();
  }, []);

  const loadData = async () => {
    try {
      const today = format(new Date(), "yyyy-MM-dd");
      const [userRes, logsRes, todayRes] = await Promise.all([
        apiRequest(apiUrl("/api/users"), { headers: getHeaders() }),
        apiRequest(apiUrl(`/api/daily-logs?days=30&end=${today}`), { headers: getHeaders() }),
        apiRequest(apiUrl(`/api/daily-logs?date=${today}`), { headers: getHeaders() }),
      ]);
      const userData = await userRes.json();
      const logsData = await logsRes.json();
      const todayLogs = await todayRes.json();
      setUser(userData);
      setLogs(logsData);
      setTodayCalories(Math.round(todayLogs[0]?.calories ?? 0));
      setForm({
        age: String(userData.age || ""),
        weight: String(userData.weight || ""),
        height: String(userData.height || ""),
        gender: userData.gender || "",
        activity_level: userData.activity_level || "",
        sport_type: userData.sport_type || "aucun",
      });
    } catch {
      // API not reachable
    }
  };

  // Le serveur recalcule les objectifs nutritionnels dès que le profil est complet
  // (source de vérité unique : src/lib/nutrition.ts côté API).
  const saveProfile = async () => {
    try {
      const res = await apiRequest(apiUrl("/api/users"), {
        method: "PUT",
        headers: getHeaders(),
        body: JSON.stringify({
          age: parseInt(form.age) || null,
          weight: parseFloat(form.weight) || null,
          height: parseInt(form.height) || null,
          gender: form.gender || null,
          activity_level: form.activity_level || null,
          sport_type: form.sport_type || "aucun",
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || data.errors?.[0]?.message || "Impossible de sauvegarder.");
      }
      setEditing(false);
      loadData();
    } catch (error) {
      Alert.alert("Erreur", error instanceof Error ? error.message : "Impossible de sauvegarder.");
    }
  };

  const handleLogout = async () => {
    try {
      await logout();
    } finally {
      router.replace("/login");
    }
  };

  const canRecalculate = form.age && form.weight && form.height && form.gender && form.activity_level;

  const recalculateGoals = async () => {
    if (!canRecalculate) return;
    setRecalculating(true);
    await saveProfile();
    setRecalculating(false);
  };

  // Nutrition averages
  const avgCalories = logs.length > 0 ? Math.round(logs.reduce((s, l) => s + l.calories, 0) / logs.length) : 0;
  const avgProtein = logs.length > 0 ? Math.round(logs.reduce((s, l) => s + l.protein, 0) / logs.length) : 0;
  const avgCarbs = logs.length > 0 ? Math.round(logs.reduce((s, l) => s + l.carbs, 0) / logs.length) : 0;
  const avgFat = logs.length > 0 ? Math.round(logs.reduce((s, l) => s + l.fat, 0) / logs.length) : 0;

  // Last 14 days for chart
  const chartDays = logs.slice(0, 14).reverse();
  const maxCal = Math.max(...chartDays.map((d) => d.calories), 1);

  return (
    <SafeAreaView style={s.container}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 40 }}>
        {/* Header */}
        <TouchableOpacity
          onPress={() => (router.canGoBack() ? router.back() : router.replace("/(tabs)"))}
          accessibilityLabel="Retour"
          accessibilityRole="button"
          style={s.backButton}
        >
          <Ionicons name="arrow-back" size={22} color={colors.ink} />
        </TouchableOpacity>
        <View style={s.header}>
          <View style={s.avatar}>
            <Text style={s.avatarText}>
              {user?.first_name?.[0] || "?"}{user?.last_name?.[0] || ""}
            </Text>
          </View>
          <Text style={s.name}>{user?.first_name} {user?.last_name}</Text>
          <Text style={s.email}>{user?.email}</Text>
        </View>

        {/* Profil incomplet : sans âge, poids, taille, sexe et activité, les objectifs restent des valeurs par défaut */}
        {user && !(user.age && user.weight && user.height && user.gender && user.activity_level) && !editing && (
          <View style={s.welcomeCard}>
            <Text style={s.welcomeTitle}>
              {bienvenue ? `Bienvenue ${user.first_name} !` : "Profil à compléter"}
            </Text>
            <Text style={s.welcomeText}>
              Indiquez votre âge, votre poids, votre taille et votre activité : TodoCook calculera vos objectifs
              nutritionnels et les portions conseillées. En attendant, l'objectif est de {user.daily_calorie_goal} kcal par jour.
            </Text>
            <TouchableOpacity style={s.welcomeBtn} onPress={() => { setShowInfo(true); setEditing(true); }}>
              <Text style={s.welcomeBtnText}>Compléter mon profil</Text>
            </TouchableOpacity>
          </View>
        )}

        <TouchableOpacity style={s.section} onPress={() => router.push("/progression")} accessibilityRole="button">
          <View style={s.sectionHeader}>
            <Ionicons name="trending-up-outline" size={18} color={colors.primary[600]} />
            <Text style={s.sectionTitle}>Ma progression</Text>
            <Ionicons name="chevron-forward" size={18} color={colors.gray[400]} />
          </View>
        </TouchableOpacity>

        {/* Personal info */}
        <TouchableOpacity style={s.section} onPress={() => setShowInfo(!showInfo)}>
          <View style={s.sectionHeader}>
            <Ionicons name="person-outline" size={18} color={colors.primary[600]} />
            <Text style={s.sectionTitle}>Informations personnelles</Text>
            <Ionicons name={showInfo ? "chevron-up" : "chevron-down"} size={18} color={colors.gray[400]} />
          </View>
        </TouchableOpacity>

        {showInfo && (
          <View style={s.infoCard}>
            {editing ? (
              <>
                <View style={s.formRow}>
                  <Text style={s.formLabel}>Âge</Text>
                  <TextInput
                    style={s.formInput}
                    value={form.age}
                    onChangeText={(v) => setForm({ ...form, age: v })}
                    keyboardType="numeric"
                  />
                </View>
                <View style={s.formRow}>
                  <Text style={s.formLabel}>Poids (kg)</Text>
                  <TextInput
                    style={s.formInput}
                    value={form.weight}
                    onChangeText={(v) => setForm({ ...form, weight: v })}
                    keyboardType="decimal-pad"
                  />
                </View>
                <View style={s.formRow}>
                  <Text style={s.formLabel}>Taille (cm)</Text>
                  <TextInput
                    style={s.formInput}
                    value={form.height}
                    onChangeText={(v) => setForm({ ...form, height: v })}
                    keyboardType="numeric"
                  />
                </View>
                <View style={s.formRow}>
                  <Text style={s.formLabel}>Sexe</Text>
                  <View style={s.genderRow}>
                    {["homme", "femme"].map((g) => (
                      <TouchableOpacity
                        key={g}
                        style={[s.genderBtn, form.gender === g && s.genderBtnActive]}
                        onPress={() => setForm({ ...form, gender: g })}
                      >
                        <Text style={[s.genderText, form.gender === g && { color: colors.white }]}>
                          {g.charAt(0).toUpperCase() + g.slice(1)}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>
                <View style={s.formRow}>
                  <Text style={s.formLabel}>Niveau d'activité</Text>
                  <View style={s.activityRow}>
                    {[
                      { value: "sedentaire", label: "Sédentaire" },
                      { value: "leger", label: "Léger" },
                      { value: "modere", label: "Modéré" },
                      { value: "actif", label: "Actif" },
                      { value: "tres_actif", label: "Très actif" },
                    ].map((level) => (
                      <TouchableOpacity
                        key={level.value}
                        style={[s.activityBtn, form.activity_level === level.value && s.activityBtnActive]}
                        onPress={() => setForm({ ...form, activity_level: level.value })}
                      >
                        <Text style={[s.activityText, form.activity_level === level.value && { color: colors.white }]}>
                          {level.label}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>
                <View style={s.formRow}>
                  <Text style={s.formLabel}>Sport pratiqué</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} style={s.sportScroll}>
                    {[
                      { value: "aucun", label: "Aucun" },
                      { value: "musculation", label: "Musculation" },
                      { value: "course_a_pied", label: "Course" },
                      { value: "natation", label: "Natation" },
                      { value: "cyclisme", label: "Cyclisme" },
                      { value: "football", label: "Football" },
                      { value: "basketball", label: "Basketball" },
                      { value: "tennis", label: "Tennis" },
                      { value: "boxe", label: "Boxe" },
                      { value: "crossfit", label: "CrossFit" },
                      { value: "yoga", label: "Yoga" },
                      { value: "autre", label: "Autre" },
                    ].map((sport) => (
                      <TouchableOpacity
                        key={sport.value}
                        style={[s.sportBtn, form.sport_type === sport.value && s.sportBtnActive]}
                        onPress={() => setForm({ ...form, sport_type: sport.value })}
                      >
                        <Text style={[s.sportText, form.sport_type === sport.value && { color: colors.white }]}>
                          {sport.label}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </ScrollView>
                </View>
                {canRecalculate && (
                  <TouchableOpacity
                    style={[s.recalcBtn, recalculating && { opacity: 0.5 }]}
                    onPress={recalculateGoals}
                    disabled={recalculating}
                  >
                    <Ionicons name="calculator-outline" size={16} color={colors.accent[600]} />
                    <Text style={s.recalcText}>
                      {recalculating ? "Calcul..." : "Recalculer les besoins nutritionnels"}
                    </Text>
                  </TouchableOpacity>
                )}
                <View style={s.editActions}>
                  <TouchableOpacity style={s.cancelBtn} onPress={() => setEditing(false)}>
                    <Text style={s.cancelText}>Annuler</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={s.saveBtn} onPress={saveProfile}>
                    <Text style={s.saveText}>Sauvegarder</Text>
                  </TouchableOpacity>
                </View>
              </>
            ) : (
              <>
                <View style={s.infoRow}>
                  <Text style={s.infoLabel}>Âge</Text>
                  <Text style={s.infoValue}>{user?.age || "-"} ans</Text>
                </View>
                <View style={s.infoRow}>
                  <Text style={s.infoLabel}>Poids</Text>
                  <Text style={s.infoValue}>{user?.weight || "-"} kg</Text>
                </View>
                <View style={s.infoRow}>
                  <Text style={s.infoLabel}>Taille</Text>
                  <Text style={s.infoValue}>{user?.height || "-"} cm</Text>
                </View>
                <View style={s.infoRow}>
                  <Text style={s.infoLabel}>Sexe</Text>
                  <Text style={s.infoValue}>{user?.gender || "-"}</Text>
                </View>
                <View style={s.infoRow}>
                  <Text style={s.infoLabel}>Activité</Text>
                  <Text style={s.infoValue}>{user?.activity_level || "-"}</Text>
                </View>
                {user?.sport_type && user.sport_type !== "aucun" && (
                  <View style={s.infoRow}>
                    <Text style={s.infoLabel}>Sport</Text>
                    <Text style={s.infoValue}>{user.sport_type}</Text>
                  </View>
                )}
                <TouchableOpacity style={s.editBtn} onPress={() => setEditing(true)}>
                  <Ionicons name="create-outline" size={16} color={colors.primary[600]} />
                  <Text style={s.editText}>Modifier</Text>
                </TouchableOpacity>
              </>
            )}
          </View>
        )}

        {/* Nutrition advice - personalized recommendations */}
        {user && user.daily_calorie_goal > 0 && (
          <View style={s.adviceCard}>
            <View style={s.adviceHeader}>
              <Ionicons name="bulb-outline" size={20} color={colors.accent[600]} />
              <Text style={s.adviceTitle}>Conseils nutrition</Text>
            </View>
            <Text style={s.adviceSubtitle}>Basé sur votre profil, vos besoins journaliers estimés :</Text>
            <View style={s.adviceGrid}>
              <View style={s.adviceItem}>
                <Ionicons name="flame" size={20} color={colors.accent[500]} />
                <Text style={s.adviceValue}>{user.daily_calorie_goal}</Text>
                <Text style={s.adviceLabel}>kcal</Text>
              </View>
              <View style={s.adviceItem}>
                <Ionicons name="fitness" size={20} color={colors.red[500]} />
                <Text style={s.adviceValue}>{user.daily_protein_goal}g</Text>
                <Text style={s.adviceLabel}>Protéines</Text>
              </View>
              <View style={s.adviceItem}>
                <Ionicons name="leaf" size={20} color={colors.amber[600]} />
                <Text style={s.adviceValue}>{user.daily_carbs_goal}g</Text>
                <Text style={s.adviceLabel}>Glucides</Text>
              </View>
              <View style={s.adviceItem}>
                <Ionicons name="water" size={20} color={colors.blue[600]} />
                <Text style={s.adviceValue}>{user.daily_fat_goal}g</Text>
                <Text style={s.adviceLabel}>Lipides</Text>
              </View>
            </View>
            {/* Today's calorie progress */}
            <View style={s.progressSection}>
              <View style={s.progressHeader}>
                <Text style={s.progressLabel}>Aujourd'hui</Text>
                <Text style={s.progressValue}>{todayCalories} / {user.daily_calorie_goal} kcal</Text>
              </View>
              <View style={s.progressBg}>
                <View
                  style={[
                    s.progressBar,
                    {
                      width: `${Math.min((todayCalories / user.daily_calorie_goal) * 100, 100)}%`,
                      backgroundColor: todayCalories < user.daily_calorie_goal * 0.7
                        ? colors.primary[500]
                        : todayCalories < user.daily_calorie_goal * 0.9
                        ? colors.accent[500]
                        : colors.red[500],
                    },
                  ]}
                />
              </View>
            </View>
          </View>
        )}

        {/* Nutrition stats */}
        <View style={s.section}>
          <View style={s.sectionHeader}>
            <Ionicons name="nutrition-outline" size={18} color={colors.accent[500]} />
            <Text style={s.sectionTitle}>Nutrition (30 jours)</Text>
          </View>
        </View>

        <View style={s.statsCard}>
          <View style={s.statsGrid}>
            <View style={s.statItem}>
              <Text style={s.statValue}>{avgCalories}</Text>
              <Text style={s.statLabel}>kcal/jour</Text>
            </View>
            <View style={s.statItem}>
              <Text style={s.statValue}>{avgProtein}g</Text>
              <Text style={s.statLabel}>Protéines</Text>
            </View>
            <View style={s.statItem}>
              <Text style={s.statValue}>{avgCarbs}g</Text>
              <Text style={s.statLabel}>Glucides</Text>
            </View>
            <View style={s.statItem}>
              <Text style={s.statValue}>{avgFat}g</Text>
              <Text style={s.statLabel}>Lipides</Text>
            </View>
          </View>

          {/* Mini bar chart */}
          <View style={s.chartRow}>
            {chartDays.map((day, i) => {
              const h = Math.max((day.calories / maxCal) * 60, 4);
              const pct = user ? day.calories / user.daily_calorie_goal : 0;
              const barColor = pct < 0.7 ? colors.primary[400] : pct < 0.9 ? colors.accent[400] : colors.red[400];
              return (
                <View key={i} style={s.chartBar}>
                  <View style={[s.bar, { height: h, backgroundColor: barColor }]} />
                </View>
              );
            })}
          </View>
        </View>

        {/* Create recipe button */}
        <TouchableOpacity
          style={s.createBtn}
          onPress={() => router.push("/creation-recette")}
        >
          <Ionicons name="add-circle" size={22} color={colors.white} />
          <Text style={s.createText}>Créer une recette</Text>
        </TouchableOpacity>

        <TouchableOpacity style={s.myRecipesBtn} onPress={() => router.push("/mes-recettes")}>
          <Ionicons name="book-outline" size={20} color={colors.gray[700]} />
          <Text style={s.myRecipesText}>Mes recettes</Text>
        </TouchableOpacity>

        {user && (
          <AccountSettings
            email={user.email}
            onEmailChanged={(email) => setUser({ ...user, email })}
            onDeleted={() => router.replace("/login")}
          />
        )}

        {/* Logout button */}
        <TouchableOpacity style={s.logoutBtn} onPress={handleLogout}>
          <Ionicons name="log-out-outline" size={20} color={colors.red[500]} />
          <Text style={s.logoutText}>Se déconnecter</Text>
        </TouchableOpacity>

        <View style={{ height: 24 }} />
      </ScrollView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  backButton: { marginLeft: 20, marginTop: 8, width: 44, height: 44, borderRadius: 22, backgroundColor: colors.white, alignItems: "center", justifyContent: "center" },
  container: { flex: 1, backgroundColor: colors.gray[50] },
  header: { alignItems: "center", paddingTop: 24, paddingBottom: 16 },
  avatar: { width: 72, height: 72, borderRadius: 36, backgroundColor: colors.primary[500], justifyContent: "center", alignItems: "center" },
  avatarText: { fontSize: 26, fontWeight: "bold", color: colors.white },
  name: { fontSize: 20, fontWeight: "bold", color: colors.gray[900], marginTop: 12 },
  email: { fontSize: 13, color: colors.gray[500], marginTop: 2 },
  section: { marginHorizontal: 20, marginTop: 16 },
  sectionHeader: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: colors.white, padding: 14, borderRadius: 14, shadowColor: "#000", shadowOpacity: 0.03, shadowRadius: 4, elevation: 1 },
  welcomeCard: { marginHorizontal: 20, marginTop: 16, backgroundColor: colors.primary[50], borderRadius: 16, padding: 16, borderWidth: 1, borderColor: colors.primary[200], gap: 8 },
  welcomeTitle: { fontSize: 16, fontWeight: "700", color: colors.primary[700] },
  welcomeText: { fontSize: 13, lineHeight: 19, color: colors.gray[700] },
  welcomeBtn: { alignSelf: "flex-start", backgroundColor: colors.primary[500], borderRadius: 10, paddingHorizontal: 14, paddingVertical: 9 },
  welcomeBtnText: { color: colors.white, fontWeight: "700", fontSize: 13 },
  sectionTitle: { flex: 1, fontSize: 14, fontWeight: "700", color: colors.gray[900] },
  infoCard: { marginHorizontal: 20, marginTop: 8, backgroundColor: colors.white, borderRadius: 14, padding: 16, shadowColor: "#000", shadowOpacity: 0.03, shadowRadius: 4, elevation: 1 },
  infoRow: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.gray[100] },
  infoLabel: { fontSize: 13, color: colors.gray[500] },
  infoValue: { fontSize: 13, fontWeight: "600", color: colors.gray[900] },
  editBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, marginTop: 12, paddingVertical: 10 },
  editText: { color: colors.primary[600], fontWeight: "600", fontSize: 13 },
  formRow: { marginBottom: 12 },
  formLabel: { fontSize: 12, color: colors.gray[500], marginBottom: 4 },
  formInput: { backgroundColor: colors.gray[50], borderRadius: 10, paddingHorizontal: 14, paddingVertical: 10, fontSize: 14, borderWidth: 1, borderColor: colors.gray[200] },
  genderRow: { flexDirection: "row", gap: 10 },
  genderBtn: { flex: 1, paddingVertical: 10, borderRadius: 10, borderWidth: 1, borderColor: colors.gray[200], alignItems: "center" },
  genderBtnActive: { backgroundColor: colors.primary[500], borderColor: colors.primary[500] },
  genderText: { fontSize: 13, fontWeight: "600", color: colors.gray[600] },
  editActions: { flexDirection: "row", gap: 10, marginTop: 16 },
  cancelBtn: { flex: 1, paddingVertical: 12, borderRadius: 12, backgroundColor: colors.gray[100], alignItems: "center" },
  cancelText: { fontWeight: "600", color: colors.gray[600] },
  saveBtn: { flex: 1, paddingVertical: 12, borderRadius: 12, backgroundColor: colors.primary[500], alignItems: "center" },
  saveText: { fontWeight: "600", color: colors.white },
  statsCard: { marginHorizontal: 20, marginTop: 8, backgroundColor: colors.white, borderRadius: 14, padding: 16, shadowColor: "#000", shadowOpacity: 0.03, shadowRadius: 4, elevation: 1 },
  statsGrid: { flexDirection: "row", justifyContent: "space-around" },
  statItem: { alignItems: "center" },
  statValue: { fontSize: 18, fontWeight: "bold", color: colors.gray[900] },
  statLabel: { fontSize: 10, color: colors.gray[500], marginTop: 2 },
  chartRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-end", height: 70, marginTop: 16, paddingTop: 10, borderTopWidth: 1, borderTopColor: colors.gray[100] },
  chartBar: { flex: 1, alignItems: "center", justifyContent: "flex-end" },
  bar: { width: 12, borderRadius: 4 },
  createBtn: { marginHorizontal: 20, marginTop: 20, backgroundColor: colors.primary[500], borderRadius: 14, paddingVertical: 16, flexDirection: "row", justifyContent: "center", alignItems: "center", gap: 8, shadowColor: colors.primary[500], shadowOpacity: 0.3, shadowRadius: 8, elevation: 4 },
  createText: { color: colors.white, fontSize: 16, fontWeight: "700" },
  activityRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  activityBtn: { paddingVertical: 8, paddingHorizontal: 12, borderRadius: 8, borderWidth: 1, borderColor: colors.gray[200], backgroundColor: colors.white },
  activityBtnActive: { backgroundColor: colors.primary[500], borderColor: colors.primary[500] },
  activityText: { fontSize: 12, fontWeight: "500", color: colors.gray[600] },
  sportScroll: { flexDirection: "row" },
  sportBtn: { paddingVertical: 8, paddingHorizontal: 14, borderRadius: 8, borderWidth: 1, borderColor: colors.gray[200], backgroundColor: colors.white, marginRight: 8 },
  sportBtnActive: { backgroundColor: colors.accent[500], borderColor: colors.accent[500] },
  sportText: { fontSize: 12, fontWeight: "500", color: colors.gray[600] },
  myRecipesBtn: { marginHorizontal: 20, marginTop: 10, backgroundColor: colors.white, borderRadius: 14, paddingVertical: 14, flexDirection: "row", justifyContent: "center", alignItems: "center", gap: 8, borderWidth: 1, borderColor: colors.gray[200] },
  myRecipesText: { fontSize: 15, fontWeight: "600", color: colors.gray[700] },
  logoutBtn: { marginHorizontal: 20, marginTop: 16, backgroundColor: colors.red[50], borderRadius: 14, paddingVertical: 14, flexDirection: "row", justifyContent: "center", alignItems: "center", gap: 8, borderWidth: 1, borderColor: colors.red[200] },
  logoutText: { color: colors.red[500], fontSize: 15, fontWeight: "600" },
  recalcBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingVertical: 12, marginTop: 8, backgroundColor: colors.accent[50], borderRadius: 10, borderWidth: 1, borderColor: colors.accent[200] },
  recalcText: { color: colors.accent[600], fontSize: 13, fontWeight: "600" },
  adviceCard: { marginHorizontal: 20, marginTop: 16, backgroundColor: colors.accent[50], borderRadius: 14, padding: 16, borderWidth: 1, borderColor: colors.accent[200] },
  adviceHeader: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 8 },
  adviceTitle: { fontSize: 15, fontWeight: "700", color: colors.accent[700] },
  adviceSubtitle: { fontSize: 12, color: colors.gray[600], marginBottom: 12 },
  adviceGrid: { flexDirection: "row", justifyContent: "space-around" },
  adviceItem: { alignItems: "center" },
  adviceValue: { fontSize: 18, fontWeight: "bold", color: colors.gray[900], marginTop: 4 },
  adviceLabel: { fontSize: 10, color: colors.gray[500], marginTop: 2 },
  progressSection: { marginTop: 16, paddingTop: 16, borderTopWidth: 1, borderTopColor: colors.accent[200] },
  progressHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 8 },
  progressLabel: { fontSize: 13, fontWeight: "600", color: colors.gray[700] },
  progressValue: { fontSize: 13, fontWeight: "700", color: colors.gray[900] },
  progressBg: { height: 10, backgroundColor: colors.white, borderRadius: 5, overflow: "hidden" },
  progressBar: { height: 10, borderRadius: 5 },
});
