/**
 * Polices de la refonte (chargées dans app/_layout.tsx) : Inter pour le texte, Bricolage Grotesque
 * pour les titres. En React Native, chaque graisse est une famille à part entière.
 */
export const fonts = {
  regular: "Inter_400Regular",
  medium: "Inter_500Medium",
  semibold: "Inter_600SemiBold",
  bold: "Inter_700Bold",
  display: "BricolageGrotesque_700Bold",
  displaySemibold: "BricolageGrotesque_600SemiBold",
};

/** Chiffres à chasse fixe (calories, quantités) */
export const numeric = { fontVariant: ["tabular-nums" as const] };
