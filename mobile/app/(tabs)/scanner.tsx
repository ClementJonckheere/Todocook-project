import { useState, useRef } from "react";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  Image,
  Alert,
  ActivityIndicator,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { CameraView, useCameraPermissions } from "expo-camera";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { colors } from "../../src/theme/colors";
import { TAB_BAR_SPACE } from "../../src/theme/layout";
import { apiUrl, getHeaders, apiRequest } from "../../src/lib/api";
import { shownValue } from "../../src/lib/food-journal";
import { useToday } from "../../src/lib/use-today";
import { PantryAddForm } from "../../src/components/PantryAddForm";

interface Product {
  id: number;
  name: string;
  brand: string;
  category: string;
  // null : valeur inconnue sur Open Food Facts
  calories: number | null;
  protein: number | null;
  carbs: number | null;
  fat: number | null;
  fiber: number;
  image_url: string;
  barcode: string;
  package_quantity: number | null;
  package_unit: "g" | "ml" | null;
}

export default function ScannerScreen() {
  const router = useRouter();
  // Jour du journal quand le scan est lancé depuis le journal alimentaire
  const { date } = useLocalSearchParams<{ date?: string }>();
  const [permission, requestPermission] = useCameraPermissions();
  const [scanning, setScanning] = useState(false);
  const [manualBarcode, setManualBarcode] = useState("");
  const [product, setProduct] = useState<Product | null>(null);
  const [nutritionComplete, setNutritionComplete] = useState(true);
  const [loading, setLoading] = useState(false);
  const [added, setAdded] = useState("");
  const today = useToday();
  const scannedRef = useRef(false);

  const lookupBarcode = async (barcode: string) => {
    setLoading(true);
    setProduct(null);
    setAdded("");
    const url = apiUrl(`/api/scanner?barcode=${encodeURIComponent(barcode)}`);
    try {
      const res = await apiRequest(url, { headers: getHeaders() });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.product) {
        setProduct(data.product);
        setNutritionComplete(data.nutrition_complete !== false);
      } else if (res.status === 404) {
        Alert.alert("Produit non trouvé", data.error || "Ce code-barres n'a pas été reconnu.");
      } else {
        // 400 (code-barres invalide), 503 (Open Food Facts injoignable)…
        Alert.alert("Erreur", data.error || "Erreur serveur lors de la recherche du produit.");
      }
    } catch (err) {
      console.error("Scanner error:", err);
      Alert.alert("Erreur", "Impossible de contacter le serveur.");
    }
    setLoading(false);
  };

  const handleBarcodeScan = ({ data }: { data: string }) => {
    if (scannedRef.current) return;
    scannedRef.current = true;
    setScanning(false);
    lookupBarcode(data);
    setTimeout(() => { scannedRef.current = false; }, 2000);
  };

  if (!permission) {
    return <View style={s.container} />;
  }

  return (
    <SafeAreaView style={s.container}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: TAB_BAR_SPACE }}>
        <View style={s.header}>
          <Text style={s.title}>Scanner</Text>
          <Text style={s.subtitle}>Scannez un produit pour l'ajouter</Text>
        </View>

        {/* Camera / Scanner */}
        {scanning ? (
          <View style={s.cameraWrapper}>
            <CameraView
              style={s.camera}
              facing="back"
              barcodeScannerSettings={{ barcodeTypes: ["ean13", "ean8", "upc_a", "upc_e"] }}
              onBarcodeScanned={handleBarcodeScan}
            />
            <View style={s.cameraOverlay}>
              <View style={s.scanFrame} />
            </View>
            <TouchableOpacity style={s.closeCameraBtn} onPress={() => setScanning(false)}>
              <Ionicons name="close" size={28} color={colors.white} />
            </TouchableOpacity>
          </View>
        ) : (
          <View style={s.actionsCard}>
            <TouchableOpacity
              style={s.scanBtn}
              onPress={() => {
                if (!permission.granted) {
                  requestPermission();
                } else {
                  setScanning(true);
                }
              }}
            >
              <Ionicons name="camera-outline" size={28} color={colors.white} />
              <Text style={s.scanBtnText}>Scanner un code-barres</Text>
            </TouchableOpacity>

            <View style={s.divider}>
              <View style={s.dividerLine} />
              <Text style={s.dividerText}>ou</Text>
              <View style={s.dividerLine} />
            </View>

            <View style={s.manualRow}>
              <TextInput
                style={s.manualInput}
                placeholder="Entrer un code-barres"
                value={manualBarcode}
                onChangeText={setManualBarcode}
                keyboardType="numeric"
              />
              <TouchableOpacity
                style={s.manualBtn}
                onPress={() => manualBarcode && lookupBarcode(manualBarcode)}
              >
                <Ionicons name="search" size={20} color={colors.white} />
              </TouchableOpacity>
            </View>
          </View>
        )}

        {/* Loading */}
        {loading && (
          <View style={s.loadingCard}>
            <ActivityIndicator size="large" color={colors.primary[500]} />
            <Text style={s.loadingText}>Recherche du produit...</Text>
          </View>
        )}

        {/* Product result */}
        {product && (
          <View style={s.productCard}>
            {product.image_url ? (
              <Image source={{ uri: product.image_url }} style={s.productImage} resizeMode="contain" />
            ) : null}
            <Text style={s.productName}>{product.name}</Text>
            {product.brand ? <Text style={s.productBrand}>{product.brand}</Text> : null}

            <View style={s.nutritionGrid}>
              <View style={s.nutritionItem}>
                <Text style={s.nutritionValue}>{shownValue(product.calories)}</Text>
                <Text style={s.nutritionLabel}>kcal</Text>
              </View>
              <View style={s.nutritionItem}>
                <Text style={s.nutritionValue}>{shownValue(product.protein, "g")}</Text>
                <Text style={s.nutritionLabel}>Protéines</Text>
              </View>
              <View style={s.nutritionItem}>
                <Text style={s.nutritionValue}>{shownValue(product.carbs, "g")}</Text>
                <Text style={s.nutritionLabel}>Glucides</Text>
              </View>
              <View style={s.nutritionItem}>
                <Text style={s.nutritionValue}>{shownValue(product.fat, "g")}</Text>
                <Text style={s.nutritionLabel}>Lipides</Text>
              </View>
            </View>

            {added ? (
              <View style={s.addedBox}>
                <Ionicons name="checkmark-circle" size={22} color={colors.primary[600]} />
                <View style={{ flex: 1 }}>
                  <Text style={s.addedTitle}>Ajouté au garde-manger</Text>
                  <Text style={s.addedText}>{added}</Text>
                </View>
              </View>
            ) : (
              <PantryAddForm key={product.id} product={product} today={today} onAdded={setAdded} />
            )}

            {nutritionComplete ? (
              <TouchableOpacity
                style={s.journalBtn}
                onPress={() =>
                  router.push({
                    pathname: "/journal-alimentaire",
                    params: { aliment: String(product.id), ...(date ? { date } : {}) },
                  })
                }
              >
                <Ionicons name="nutrition-outline" size={20} color={colors.primary[600]} />
                <Text style={s.journalBtnText}>J'en ai mangé : ajouter au journal</Text>
              </TouchableOpacity>
            ) : (
              <Text style={s.incompleteText}>
                Valeurs nutritionnelles incomplètes sur Open Food Facts : ce produit ne peut pas être
                ajouté au journal. Cherchez un aliment équivalent par son nom.
              </Text>
            )}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.gray[50] },
  header: { paddingHorizontal: 20, paddingTop: 16, paddingBottom: 8 },
  title: { fontSize: 22, fontWeight: "bold", color: colors.gray[900] },
  subtitle: { fontSize: 14, color: colors.gray[500], marginTop: 2 },
  cameraWrapper: { marginHorizontal: 20, marginTop: 16, borderRadius: 20, overflow: "hidden", height: 320, position: "relative" },
  camera: { flex: 1 },
  cameraOverlay: { ...StyleSheet.absoluteFill, justifyContent: "center", alignItems: "center" },
  scanFrame: { width: 220, height: 220, borderWidth: 2, borderColor: colors.primary[400], borderRadius: 16 },
  closeCameraBtn: { position: "absolute", top: 12, right: 12, width: 40, height: 40, borderRadius: 20, backgroundColor: "rgba(0,0,0,0.5)", justifyContent: "center", alignItems: "center" },
  actionsCard: { marginHorizontal: 20, marginTop: 16, backgroundColor: colors.white, borderRadius: 20, padding: 20, shadowColor: "#000", shadowOpacity: 0.05, shadowRadius: 8, elevation: 2 },
  scanBtn: { backgroundColor: colors.primary[500], borderRadius: 16, paddingVertical: 18, flexDirection: "row", justifyContent: "center", alignItems: "center", gap: 10 },
  scanBtnText: { color: colors.white, fontSize: 16, fontWeight: "700" },
  divider: { flexDirection: "row", alignItems: "center", marginVertical: 16 },
  dividerLine: { flex: 1, height: 1, backgroundColor: colors.gray[200] },
  dividerText: { marginHorizontal: 12, color: colors.gray[400], fontSize: 13 },
  manualRow: { flexDirection: "row", gap: 10 },
  manualInput: { flex: 1, backgroundColor: colors.gray[50], borderRadius: 12, paddingHorizontal: 16, paddingVertical: 14, fontSize: 15, borderWidth: 1, borderColor: colors.gray[200] },
  manualBtn: { width: 50, backgroundColor: colors.primary[500], borderRadius: 12, justifyContent: "center", alignItems: "center" },
  loadingCard: { marginHorizontal: 20, marginTop: 16, backgroundColor: colors.white, borderRadius: 20, padding: 32, alignItems: "center" },
  loadingText: { fontSize: 14, color: colors.gray[500], marginTop: 12 },
  productCard: { marginHorizontal: 20, marginTop: 16, backgroundColor: colors.white, borderRadius: 20, padding: 20, alignItems: "center", shadowColor: "#000", shadowOpacity: 0.05, shadowRadius: 8, elevation: 2, marginBottom: 24 },
  productImage: { width: 120, height: 120, borderRadius: 12, marginBottom: 12 },
  productName: { fontSize: 18, fontWeight: "bold", color: colors.gray[900], textAlign: "center" },
  productBrand: { fontSize: 13, color: colors.gray[500], marginTop: 4 },
  nutritionGrid: { flexDirection: "row", justifyContent: "space-around", width: "100%", marginTop: 16, paddingVertical: 12, borderTopWidth: 1, borderBottomWidth: 1, borderColor: colors.gray[100] },
  nutritionItem: { alignItems: "center" },
  nutritionValue: { fontSize: 16, fontWeight: "bold", color: colors.gray[900] },
  nutritionLabel: { fontSize: 10, color: colors.gray[500], marginTop: 2 },
  addedBox: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: colors.primary[50], borderRadius: 14, padding: 14, marginTop: 16, width: "100%" },
  addedTitle: { fontSize: 14, fontWeight: "700", color: colors.primary[700] },
  addedText: { fontSize: 12, color: colors.primary[600], marginTop: 2 },
  journalBtn: { flexDirection: "row", alignItems: "center", gap: 8, borderWidth: 1, borderColor: colors.primary[200], borderRadius: 14, paddingVertical: 13, paddingHorizontal: 24, marginTop: 10, width: "100%", justifyContent: "center" },
  incompleteText: { marginTop: 10, fontSize: 13, lineHeight: 18, color: colors.amber[700], backgroundColor: colors.amber[100], borderRadius: 12, padding: 12, textAlign: "center" },
  journalBtnText: { color: colors.primary[600], fontSize: 15, fontWeight: "700" },
});
