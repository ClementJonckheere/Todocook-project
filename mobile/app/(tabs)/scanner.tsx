import { useCallback, useEffect, useRef, useState } from "react";
import { View, Text, TextInput, Pressable, ScrollView, StyleSheet, Linking } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { CameraView, useCameraPermissions } from "expo-camera";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { format, parseISO } from "date-fns";
import { fr } from "date-fns/locale";
import { apiRequest, apiUrl } from "../../src/lib/api";
import { useToday } from "../../src/lib/use-today";
import { ProductSheet, type ScannedProduct, type ScanTarget } from "../../src/components/scanner/ProductSheet";
import { Toast, type ToastAction } from "../../src/components/ui/Toast";
import { colors } from "../../src/theme/colors";
import { fonts } from "../../src/theme/typography";
import { TAB_BAR_SPACE } from "../../src/theme/layout";

const NIGHT = "#0E1411";
const isDay = (value?: string) => !!value && /^\d{4}-\d{2}-\d{2}$/.test(value);

/**
 * Scanner : la caméra s'ouvre dès l'arrivée sur l'onglet ; le produit reconnu s'affiche dans un panneau
 * qui suit l'écran d'origine (journal → « Au journal », sinon « Au garde-manger »), puis le scan reprend.
 */
export default function ScannerScreen() {
  const router = useRouter();
  const today = useToday();
  // Origine : ouvert depuis le journal (?from=journal&date=AAAA-MM-JJ) ou directement
  const params = useLocalSearchParams<{ from?: string; date?: string }>();
  const fromJournal = params.from === "journal" || isDay(params.date);
  const origin: ScanTarget = fromJournal ? "journal" : "stock";
  const journalDay = isDay(params.date) && params.date! <= today ? params.date! : today;

  const [permission, requestPermission] = useCameraPermissions();
  const [focused, setFocused] = useState(false);
  const [manual, setManual] = useState("");
  const [lookup, setLookup] = useState<{ state: "idle" | "searching" | "error"; message: string }>({ state: "idle", message: "" });
  const [product, setProduct] = useState<{ item: ScannedProduct; nutritionComplete: boolean } | null>(null);
  const [toast, setToast] = useState<{ message: string; actions: ToastAction[] } | null>(null);
  const busyRef = useRef(false);
  const lastCode = useRef<{ code: string; at: number } | null>(null);
  const dismissToast = useCallback(() => setToast(null), []);

  // Caméra active seulement quand l'onglet est affiché
  useFocusEffect(useCallback(() => {
    setFocused(true);
    return () => setFocused(false);
  }, []));

  // Première visite : la permission est demandée tout de suite, sans bouton intermédiaire
  useEffect(() => {
    if (focused && permission && !permission.granted && permission.status === "undetermined" && permission.canAskAgain) {
      requestPermission().catch(() => undefined);
    }
  }, [focused, permission, requestPermission]);

  const search = useCallback(async (code: string) => {
    const barcode = code.trim();
    if (!barcode || busyRef.current) return;
    busyRef.current = true;
    setLookup({ state: "searching", message: "" });
    try {
      const res = await apiRequest(apiUrl(`/api/scanner?barcode=${encodeURIComponent(barcode)}`));
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.product) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
        setProduct({ item: data.product, nutritionComplete: data.nutrition_complete !== false });
        setLookup({ state: "idle", message: "" });
      } else {
        // 404 produit inconnu, 400 code invalide, 503 Open Food Facts injoignable…
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => undefined);
        setLookup({ state: "error", message: data.error || "Produit introuvable pour ce code-barres." });
      }
    } catch {
      setLookup({ state: "error", message: "Recherche impossible. Vérifiez la connexion et réessayez." });
    } finally {
      busyRef.current = false;
    }
  }, []);

  const onScanned = ({ data }: { data: string }) => {
    // Le même code lu plusieurs fois de suite n'est cherché qu'une fois
    const now = Date.now();
    if (lastCode.current && lastCode.current.code === data && now - lastCode.current.at < 3000) return;
    lastCode.current = { code: data, at: now };
    search(data);
  };

  const closeSheet = () => {
    setProduct(null);
    lastCode.current = null;
  };

  // En quittant le scanner, l'intention « journal » ne doit pas survivre au prochain passage par l'onglet
  const leave = (to: "journal" | "stock" | "home") => {
    router.setParams({ from: undefined, date: undefined });
    if (to === "journal") router.navigate({ pathname: "/journal-alimentaire", params: { date: journalDay } });
    else router.navigate(to === "stock" ? "/garde-manger" : "/");
  };
  const done = (message: string, target: ScanTarget) => {
    setToast({ message, actions: [{ label: target === "journal" ? "Journal" : "Stock", onPress: () => leave(target === "journal" ? "journal" : "stock") }] });
    setManual("");
    closeSheet();
  };
  const close = () => leave(fromJournal ? "journal" : "home");

  const granted = permission?.granted === true;
  const cameraOn = focused && granted && product === null;
  const status = lookup.state === "searching" ? "Recherche du produit…"
    : lookup.state === "error" ? lookup.message
    : cameraOn ? "Visez le code-barres du produit" : "";

  return (
    <SafeAreaView style={s.container} edges={["top"]}>
      <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <View style={s.header}>
          <Pressable onPress={close} accessibilityLabel="Fermer le scanner" accessibilityRole="button" style={s.close}>
            <Ionicons name="close" size={20} color={colors.white} />
          </Pressable>
          <View style={{ flex: 1 }}>
            <Text style={s.title} accessibilityRole="header">Scanner</Text>
            <Text style={s.subtitle} numberOfLines={1}>
              {fromJournal ? `Pour le journal du ${format(parseISO(journalDay), "d MMMM", { locale: fr })}` : "Au garde-manger ou au journal"}
            </Text>
          </View>
        </View>

        <View style={s.viewfinder}>
          {cameraOn && (
            <CameraView
              style={StyleSheet.absoluteFill}
              facing="back"
              barcodeScannerSettings={{ barcodeTypes: ["ean13", "ean8", "upc_a", "upc_e"] }}
              onBarcodeScanned={lookup.state === "searching" ? undefined : onScanned}
            />
          )}
          {cameraOn && (
            <View pointerEvents="none" style={s.frameWrap}>
              <View style={s.frame}><View style={s.line} /></View>
            </View>
          )}
          {!cameraOn && (
            <View style={s.paused}>
              {!permission ? (
                <Text style={s.pausedText}>Ouverture de la caméra…</Text>
              ) : !granted ? (
                <>
                  <Text style={s.pausedText}>
                    {permission.canAskAgain
                      ? "TodoCook a besoin de la caméra pour lire les codes-barres. Vous pouvez aussi saisir le code ci-dessous."
                      : "Accès à la caméra refusé. Autorisez-le dans les réglages, ou saisissez le code ci-dessous."}
                  </Text>
                  <Pressable
                    onPress={() => (permission.canAskAgain ? requestPermission() : Linking.openSettings()).catch(() => undefined)}
                    accessibilityRole="button"
                    style={s.pausedBtn}
                  >
                    <Ionicons name="camera-outline" size={18} color={colors.white} />
                    <Text style={s.pausedBtnText}>{permission.canAskAgain ? "Autoriser la caméra" : "Ouvrir les réglages"}</Text>
                  </Pressable>
                </>
              ) : (
                <Text style={s.pausedText}>Caméra en pause.</Text>
              )}
            </View>
          )}
        </View>

        <Text accessibilityLiveRegion="polite" style={[s.status, lookup.state === "error" && s.statusError]}>{status}</Text>

        <View style={s.manualRow}>
          <View style={s.manual}>
            <TextInput
              accessibilityLabel="Code-barres"
              keyboardType="number-pad"
              value={manual}
              onChangeText={(text) => setManual(text.replace(/\D/g, "").slice(0, 14))}
              placeholder="Saisir le code-barres"
              placeholderTextColor={colors.warm[600]}
              style={s.manualInput}
              returnKeyType="search"
              onSubmitEditing={() => manual.length >= 8 && search(manual)}
            />
          </View>
          <Pressable
            onPress={() => search(manual)}
            disabled={manual.length < 8 || lookup.state === "searching"}
            accessibilityLabel="Rechercher ce code-barres"
            accessibilityRole="button"
            style={[s.searchBtn, (manual.length < 8 || lookup.state === "searching") && { opacity: 0.5 }]}
          >
            <Ionicons name="search" size={20} color={colors.white} />
          </Pressable>
        </View>
      </ScrollView>

      <ProductSheet
        product={product?.item ?? null}
        nutritionComplete={product?.nutritionComplete ?? true}
        initialTarget={origin}
        today={today}
        journalDay={journalDay}
        onClose={closeSheet}
        onDone={done}
      />
      <Toast message={toast?.message ?? null} actions={toast?.actions} onDismiss={dismissToast} duration={7000} />
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: NIGHT },
  content: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: TAB_BAR_SPACE },
  header: { flexDirection: "row", alignItems: "center", gap: 12 },
  close: { width: 44, height: 44, borderRadius: 22, backgroundColor: "rgba(255,255,255,0.15)", alignItems: "center", justifyContent: "center" },
  title: { fontFamily: fonts.display, fontSize: 24, color: colors.white },
  subtitle: { fontFamily: fonts.regular, fontSize: 13, color: colors.warm[500] },
  viewfinder: { marginTop: 24, aspectRatio: 4 / 3, borderRadius: 28, overflow: "hidden", backgroundColor: colors.black },
  frameWrap: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center" },
  frame: { width: "72%", height: "46%", borderRadius: 24, borderWidth: 2, borderColor: "rgba(255,255,255,0.9)", justifyContent: "center", alignItems: "center" },
  line: { width: "85%", height: 2, borderRadius: 1, backgroundColor: "#7FD6A4" },
  paused: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center", gap: 12, padding: 24, backgroundColor: "rgba(14,20,17,0.6)" },
  pausedText: { maxWidth: 260, textAlign: "center", fontFamily: fonts.regular, fontSize: 14, lineHeight: 20, color: colors.warm[400] },
  pausedBtn: { height: 44, borderRadius: 999, backgroundColor: "rgba(255,255,255,0.15)", paddingHorizontal: 16, flexDirection: "row", alignItems: "center", gap: 8 },
  pausedBtnText: { fontFamily: fonts.semibold, fontSize: 14, color: colors.white },
  status: { marginTop: 16, minHeight: 20, textAlign: "center", fontFamily: fonts.regular, fontSize: 14, color: colors.warm[400] },
  statusError: { fontFamily: fonts.medium, color: colors.accent[300] },
  manualRow: { marginTop: 16, flexDirection: "row", gap: 8 },
  manual: { flex: 1, height: 48, borderRadius: 999, backgroundColor: "rgba(255,255,255,0.1)", paddingHorizontal: 16, justifyContent: "center" },
  manualInput: { fontFamily: fonts.regular, fontSize: 16, color: colors.white, paddingVertical: 0, outlineWidth: 0 },
  searchBtn: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.primary[500], alignItems: "center", justifyContent: "center" },
});
