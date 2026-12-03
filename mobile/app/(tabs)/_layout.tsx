import { Tabs } from "expo-router";
import { View, Text, Pressable, StyleSheet } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { BottomTabBarProps } from "expo-router/tabs";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { colors } from "../../src/theme/colors";
import { fonts } from "../../src/theme/typography";

type IconName = keyof typeof Ionicons.glyphMap;

// Cinq onglets (comme la PWA) ; le profil est un écran à part, ouvert depuis l'avatar de l'accueil
const TABS: Record<string, { label: string; icon: IconName; iconActive: IconName }> = {
  index: { label: "Accueil", icon: "home-outline", iconActive: "home" },
  calendrier: { label: "Planning", icon: "calendar-outline", iconActive: "calendar" },
  scanner: { label: "Scanner", icon: "scan", iconActive: "scan" },
  "garde-manger": { label: "Stock", icon: "basket-outline", iconActive: "basket" },
  "journal-alimentaire": { label: "Journal", icon: "create-outline", iconActive: "create" },
};

/** Barre d'onglets flottante, Scanner au centre et nommé. */
function FloatingTabBar({ state, emitter, navigateToTab }: BottomTabBarProps) {
  const insets = useSafeAreaInsets();
  const current = state.routes[state.index]?.name;
  return (
    <View pointerEvents="box-none" style={[s.wrapper, { bottom: Math.max(insets.bottom, 12) }]}>
      <View style={s.bar}>
        {state.routes.filter((route) => TABS[route.name]).map((route) => {
          const tab = TABS[route.name];
          const focused = route.name === current;
          const central = route.name === "scanner";
          const onPress = () => {
            const event = emitter.emit({ type: "tabPress", target: route.key, canPreventDefault: true });
            if (!focused && !event.defaultPrevented) {
              Haptics.selectionAsync().catch(() => undefined);
              navigateToTab(route.key);
            }
          };
          return (
            <Pressable
              key={route.key}
              onPress={onPress}
              accessibilityRole="tab"
              accessibilityState={{ selected: focused }}
              aria-selected={focused}
              accessibilityLabel={tab.label}
              style={({ pressed }) => [s.item, pressed && { transform: [{ scale: 0.95 }] }]}
            >
              {central ? (
                <View style={s.central}>
                  <Ionicons name={tab.icon} size={20} color={colors.white} />
                </View>
              ) : (
                <Ionicons name={focused ? tab.iconActive : tab.icon} size={22} color={focused ? colors.white : colors.warm[600]} />
              )}
              <Text style={[s.label, { color: central ? colors.warm[100] : focused ? colors.white : colors.warm[600], fontFamily: focused || central ? fonts.semibold : fonts.medium }]}>
                {tab.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export default function TabLayout() {
  return (
    <Tabs tabBar={(props) => <FloatingTabBar {...props} />} screenOptions={{ headerShown: false }}>
      <Tabs.Screen name="index" />
      <Tabs.Screen name="calendrier" />
      <Tabs.Screen name="scanner" />
      <Tabs.Screen name="garde-manger" />
      <Tabs.Screen name="journal-alimentaire" />
    </Tabs>
  );
}

const s = StyleSheet.create({
  wrapper: { position: "absolute", left: 16, right: 16 },
  bar: {
    height: 64, borderRadius: 999, backgroundColor: colors.ink, flexDirection: "row", alignItems: "center", justifyContent: "space-around",
    paddingHorizontal: 8, shadowColor: colors.ink, shadowOpacity: 0.22, shadowRadius: 16, shadowOffset: { width: 0, height: 12 }, elevation: 12,
  },
  item: { flex: 1, height: "100%", alignItems: "center", justifyContent: "center", gap: 2 },
  central: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.primary[500], alignItems: "center", justifyContent: "center" },
  label: { fontSize: 11 },
});
