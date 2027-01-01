"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Home, CalendarDays, ShoppingCart, ShoppingBasket, NotebookPen, type LucideIcon } from "lucide-react";

interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Autres pages rattachées à cet onglet (l'onglet reste allumé) */
  also?: string[];
}

// Cinq onglets : les achats sont accessibles depuis les courses et le stock, le profil s'ouvre depuis l'accueil
const navItems: NavItem[] = [
  { href: "/dashboard", label: "Accueil", icon: Home, also: ["/foyer", "/profile", "/mes-recettes", "/suggestions-recettes", "/progression"] },
  { href: "/calendrier", label: "Planning", icon: CalendarDays, also: ["/pense-bete"] },
  { href: "/liste-courses", label: "Courses", icon: ShoppingCart, also: ["/tickets", "/budget"] },
  { href: "/garde-manger", label: "Stock", icon: ShoppingBasket, also: ["/gaspillage", "/scanner"] },
  { href: "/journal-alimentaire", label: "Journal", icon: NotebookPen },
];

const matches = (pathname: string, path: string) => pathname === path || pathname.startsWith(`${path}/`);

export default function Navbar() {
  const pathname = usePathname();

  // Écrans plein cadre, sans barre d'onglets
  const hiddenPaths = ["/installer", "/creation-recette", "/suggestions-recettes", "/login", "/mot-de-passe-oublie", "/reinitialiser-mot-de-passe"];
  if (hiddenPaths.some((p) => pathname.startsWith(p))) return null;

  return (
    <nav
      aria-label="Navigation principale"
      className="fixed inset-x-0 z-50 px-4 pointer-events-none"
      style={{ bottom: "max(12px, env(safe-area-inset-bottom, 0px))" }}
    >
      <div className="pointer-events-auto mx-auto flex h-16 max-w-lg items-center justify-around rounded-full bg-ink px-2 shadow-float dark:bg-[#0B100D] dark:ring-1 dark:ring-white/10">
        {navItems.map((item) => {
          const active = matches(pathname, item.href) || (item.also ?? []).some((p) => matches(pathname, p));
          const Icon = item.icon;
          const central = item.href === "/liste-courses";
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={`flex h-full w-16 flex-col items-center justify-center gap-0.5 text-[11px] transition-colors active:scale-95 ${
                central ? "font-semibold text-warm-100" : active ? "font-semibold text-white" : "font-medium text-warm-600 hover:text-warm-100"
              }`}
            >
              {central ? (
                <span className={`flex h-10 w-10 items-center justify-center rounded-full text-white ${active ? "bg-primary-500 ring-2 ring-white" : "bg-primary-600"}`}>
                  <Icon size={20} strokeWidth={2} aria-hidden="true" />
                </span>
              ) : (
                <Icon size={22} strokeWidth={active ? 2.3 : 1.9} aria-hidden="true" />
              )}
              {item.label}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
