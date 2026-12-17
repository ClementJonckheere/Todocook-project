import { useEffect, useState } from "react";
import { ActivityIndicator, View } from "react-native";
import { Stack, useRouter, useSegments } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useFonts } from "expo-font";
import { Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold } from "@expo-google-fonts/inter";
import { BricolageGrotesque_600SemiBold, BricolageGrotesque_700Bold } from "@expo-google-fonts/bricolage-grotesque";
import { hasSession, loadSession, onUnauthorized } from "../src/lib/api";
import { colors } from "../src/theme/colors";

export default function RootLayout() {
  const router = useRouter();
  const segments = useSegments();
  const [sessionReady, setSessionReady] = useState(false);
  // Polices de la refonte : rien n'est affiché avant leur chargement (pas de changement de police à l'écran)
  const [fontsLoaded, fontError] = useFonts({
    Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold,
    BricolageGrotesque_600SemiBold, BricolageGrotesque_700Bold,
  });
  const ready = sessionReady && (fontsLoaded || fontError !== null);

  useEffect(() => {
    loadSession()
      .catch(() => false)
      .finally(() => setSessionReady(true));
    // Session expirée ou révoquée côté serveur : retour à l'écran de connexion
    return onUnauthorized(() => router.replace("/login"));
  }, [router]);

  useEffect(() => {
    if (!ready) return;
    // Écrans accessibles sans session
    const onPublicScreen = segments[0] === "login" || segments[0] === "inscription";
    if (!hasSession() && !onPublicScreen) router.replace("/login");
    if (hasSession() && onPublicScreen) router.replace("/(tabs)");
  }, [ready, segments, router]);

  if (!ready) {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.white }}>
        <ActivityIndicator color={colors.primary[500]} />
      </View>
    );
  }

  return (
    <>
      <StatusBar style="dark" />
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="login" />
        <Stack.Screen name="profile" options={{ animation: "slide_from_right" }} />
        <Stack.Screen name="inscription" options={{ animation: "slide_from_right" }} />
        <Stack.Screen
          name="creation-recette"
          options={{
            presentation: "modal",
            animation: "slide_from_bottom",
          }}
        />
        <Stack.Screen name="mes-recettes" options={{ animation: "slide_from_right" }} />
        <Stack.Screen name="progression" options={{ animation: "slide_from_right" }} />
        <Stack.Screen name="gaspillage" options={{ animation: "slide_from_right" }} />
        <Stack.Screen
          name="suggestions-recettes"
          options={{
            presentation: "modal",
            animation: "slide_from_right",
          }}
        />
      </Stack>
    </>
  );
}
