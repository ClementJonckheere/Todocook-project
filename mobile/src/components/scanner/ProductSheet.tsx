import { useState } from "react";
import { View, Text, Image, Pressable, StyleSheet } from "react-native";
import { BottomSheet } from "../ui/BottomSheet";
import { ScanStockForm } from "./ScanStockForm";
import { ScanJournalForm } from "./ScanJournalForm";
import type { PackagedProduct } from "../../lib/package-size";
import { colors } from "../../theme/colors";
import { fonts, numeric } from "../../theme/typography";

export interface ScannedProduct extends PackagedProduct {
  id: number;
  name: string;
  brand: string | null;
  image_url: string | null;
  calories: number | null;
  protein: number | null;
  carbs: number | null;
  fat: number | null;
}

export type ScanTarget = "stock" | "journal";

const value = (amount: number | null, unit = "") => (amount === null ? "?" : `${Math.round(amount)}${unit}`);

/**
 * Produit reconnu : un seul panneau pour les deux parcours. La bascule part de l'écran d'origine
 * (journal → « Au journal ») et le bouton final annonce ce qui sera enregistré.
 */
export function ProductSheet({ product, nutritionComplete, initialTarget, today, journalDay, onClose, onDone }: {
  product: ScannedProduct | null;
  nutritionComplete: boolean;
  initialTarget: ScanTarget;
  today: string;
  journalDay: string;
  onClose: () => void;
  onDone: (message: string, target: ScanTarget) => void;
}) {
  const [choice, setChoice] = useState<{ id: number; target: ScanTarget } | null>(null);
  const target = product && choice?.id === product.id ? choice.target : initialTarget;

  const tab = (value: ScanTarget, label: string) => {
    const on = target === value;
    return (
      <Pressable
        onPress={() => product && setChoice({ id: product.id, target: value })}
        accessibilityRole="tab"
        accessibilityState={{ selected: on }}
        aria-selected={on}
        style={[s.tab, on && s.tabOn]}
      >
        <Text style={[s.tabText, on && { color: colors.ink }]}>{label}</Text>
      </Pressable>
    );
  };

  return (
    <BottomSheet open={product !== null} title={product?.name ?? "Produit"} onClose={onClose}>
      {product && (
        <View style={{ gap: 16, paddingBottom: 8 }}>
          {(product.image_url || product.brand || product.package_quantity) && (
            <View style={s.identity}>
              {product.image_url ? (
                <View style={s.photo}>
                  <Image source={{ uri: product.image_url }} style={{ width: "100%", height: "100%" }} resizeMode="contain" accessibilityIgnoresInvertColors />
                </View>
              ) : null}
              <View style={{ flex: 1, gap: 2 }}>
                {product.brand ? <Text style={s.meta} numberOfLines={1}>{product.brand}</Text> : null}
                {product.package_quantity && product.package_unit ? (
                  <Text style={s.meta}>Emballage de {product.package_quantity.toLocaleString("fr-FR")} {product.package_unit}</Text>
                ) : null}
              </View>
            </View>
          )}
          <View style={{ gap: 6 }}>
            <View style={s.grid}>
              {[
                { label: "kcal", amount: value(product.calories) },
                { label: "protéines", amount: value(product.protein, " g") },
                { label: "glucides", amount: value(product.carbs, " g") },
                { label: "lipides", amount: value(product.fat, " g") },
              ].map((item) => (
                <View key={item.label} style={s.cell} accessibilityLabel={`${item.amount} ${item.label}`}>
                  <Text style={s.cellValue}>{item.amount}</Text>
                  <Text style={s.cellLabel}>{item.label}</Text>
                </View>
              ))}
            </View>
            <Text style={[s.cellLabel, { textAlign: "center" }]}>Pour 100 {product.package_unit === "ml" ? "ml" : "g"}</Text>
          </View>

          <View style={s.tabs} accessibilityRole="tablist" accessibilityLabel="Ajouter à">
            {tab("stock", "Au garde-manger")}
            {tab("journal", "Au journal")}
          </View>

          {target === "stock" ? (
            <ScanStockForm key={`stock-${product.id}`} product={product} today={today} onDone={(message) => onDone(message, "stock")} />
          ) : (
            <ScanJournalForm key={`journal-${product.id}`} product={product} day={journalDay} nutritionComplete={nutritionComplete} onDone={(message) => onDone(message, "journal")} />
          )}
        </View>
      )}
    </BottomSheet>
  );
}

const s = StyleSheet.create({
  identity: { flexDirection: "row", alignItems: "center", gap: 14 },
  photo: { width: 64, height: 64, borderRadius: 16, backgroundColor: colors.warm[50], overflow: "hidden" },
  meta: { fontFamily: fonts.regular, fontSize: 13, color: colors.muted },
  grid: { flexDirection: "row", gap: 8 },
  cell: { flex: 1, borderRadius: 16, backgroundColor: colors.warm[50], paddingVertical: 10, alignItems: "center", gap: 2 },
  cellValue: { fontFamily: fonts.semibold, fontSize: 16, color: colors.ink, ...numeric },
  cellLabel: { fontFamily: fonts.regular, fontSize: 11, color: colors.muted },
  tabs: { flexDirection: "row", gap: 4, borderRadius: 999, backgroundColor: colors.warm[100], padding: 4 },
  tab: { flex: 1, height: 40, borderRadius: 999, alignItems: "center", justifyContent: "center" },
  tabOn: { backgroundColor: colors.white, shadowColor: colors.ink, shadowOpacity: 0.08, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 2 },
  tabText: { fontFamily: fonts.semibold, fontSize: 14, color: colors.muted },
});
