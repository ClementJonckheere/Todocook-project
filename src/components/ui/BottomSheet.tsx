"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";

/**
 * Panneau qui remonte depuis le bas (fiche recette, recherche…). Fermeture : bouton, fond ou
 * touche Échap ; le focus entre dans le panneau à l'ouverture et revient ensuite où il était.
 */
export function BottomSheet({ open, title, onClose, children }: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    panelRef.current?.focus();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = overflow;
      previous?.focus?.();
    };
  }, [open]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center">
      <button type="button" aria-label="Fermer" tabIndex={-1} onClick={onClose} className="absolute inset-0 animate-fade-in bg-ink/45" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onKeyDown={(event) => { if (event.key === "Escape") onClose(); }}
        className="relative flex max-h-[88vh] w-full max-w-lg animate-slide-up flex-col rounded-t-[32px] bg-white outline-none dark:bg-gray-900"
        style={{ paddingBottom: "max(20px, env(safe-area-inset-bottom, 0px))" }}
      >
        <div aria-hidden="true" className="mx-auto mt-3 h-[5px] w-10 shrink-0 rounded-full bg-warm-300 dark:bg-gray-700" />
        <div className="flex items-center justify-between gap-3 px-5 pb-2 pt-3">
          <h2 className="font-display text-xl font-semibold text-ink dark:text-white">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Fermer" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-warm-50 text-ink dark:bg-gray-800 dark:text-white">
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <div className="overflow-y-auto px-5 pb-2">{children}</div>
      </div>
    </div>
  );
}
