import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  darkMode: "class",
  theme: {
    extend: {
      // Refonte « frais, calme, tactile » : un seul vert pour agir, l'abricot pour ce qui demande
      // de l'attention, un fond sauge. Les noms historiques (primary, accent, warm) sont conservés
      // pour que toutes les pages adoptent la nouvelle palette.
      colors: {
        primary: {
          50: "#F0F7F2",
          100: "#E3F0E7",
          200: "#C6DFCE",
          300: "#9CC5AB",
          400: "#4E8F6C",
          500: "#1E6B47",
          600: "#195C3D",
          700: "#14492F",
          800: "#103A26",
          900: "#0B2819",
        },
        accent: {
          50: "#FEF6F0",
          100: "#FCE9DC",
          200: "#F7D0B5",
          300: "#EFAE85",
          400: "#E08A55",
          500: "#C96A33",
          600: "#B05424",
          700: "#9A3F12",
          800: "#7A3210",
          900: "#5C250C",
        },
        warm: {
          50: "#F5F6F1",
          100: "#EEF1EA",
          200: "#E2E6DD",
          300: "#D7DDD3",
          400: "#CBD3C6",
          500: "#B9C4B3",
          600: "#A7B2AB",
        },
        ink: "#17201B",
        muted: "#5B665F",
      },
      fontFamily: {
        sans: ["'Inter Variable'", "Inter", "system-ui", "-apple-system", "sans-serif"],
        display: ["'Bricolage Grotesque Variable'", "'Inter Variable'", "system-ui", "sans-serif"],
      },
      borderRadius: {
        card: "24px",
      },
      boxShadow: {
        'card': '0 1px 2px rgba(23,32,27,0.04)',
        'card-hover': '0 2px 8px rgba(23,32,27,0.06)',
        'float': '0 12px 32px rgba(23,32,27,0.22)',
      },
      keyframes: {
        "slide-up": { from: { transform: "translateY(24px)", opacity: "0" }, to: { transform: "translateY(0)", opacity: "1" } },
        "fade-in": { from: { opacity: "0" }, to: { opacity: "1" } },
        shimmer: { "0%": { opacity: "0.55" }, "50%": { opacity: "1" }, "100%": { opacity: "0.55" } },
      },
      animation: {
        "slide-up": "slide-up 220ms cubic-bezier(0.2, 0.8, 0.2, 1)",
        "fade-in": "fade-in 160ms ease-out",
        shimmer: "shimmer 1.4s ease-in-out infinite",
      },
    },
  },
  plugins: [],
};

export default config;
