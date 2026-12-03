"use client";

import { useState } from "react";
import Image from "next/image";
import { BottomSheet } from "@/components/ui/BottomSheet";
import { ScanStockForm } from "@/components/scanner/ScanStockForm";
import { ScanJournalForm } from "@/components/scanner/ScanJournalForm";
import type { PackagedProduct } from "@/lib/package-size";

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
  const tab = (on: boolean) => `h-10 rounded-full text-sm font-semibold transition ${on ? "bg-white shadow-card dark:bg-gray-700" : "text-muted dark:text-gray-400"}`;

  return (
    <BottomSheet open={product !== null} title={product?.name ?? "Produit"} onClose={onClose}>
      {product && (
        <div className="flex flex-col gap-4 pb-2 text-ink dark:text-white">
          <div className="flex items-center gap-3.5">
            {product.image_url && (
              <span className="relative h-16 w-16 shrink-0 overflow-hidden rounded-2xl bg-warm-50 dark:bg-gray-800">
                {/* Photo déjà redimensionnée par Open Food Facts : pas de passage par l'optimiseur d'images */}
                <Image src={product.image_url} alt="" fill unoptimized sizes="64px" className="object-contain" />
              </span>
            )}
            <span className="flex min-w-0 flex-col gap-0.5 text-[13px] text-muted dark:text-gray-400">
              {product.brand && <span className="truncate">{product.brand}</span>}
              {product.package_quantity && product.package_unit && <span>Emballage de {product.package_quantity.toLocaleString("fr-FR")} {product.package_unit}</span>}
            </span>
          </div>
          <dl className="grid grid-cols-4 gap-2 text-center">
            {[
              { label: "kcal", amount: value(product.calories) },
              { label: "protéines", amount: value(product.protein, " g") },
              { label: "glucides", amount: value(product.carbs, " g") },
              { label: "lipides", amount: value(product.fat, " g") },
            ].map((item) => (
              <div key={item.label} className="flex flex-col-reverse gap-0.5 rounded-2xl bg-warm-50 px-1 py-2.5 dark:bg-gray-800">
                <dt className="text-[11px] text-muted dark:text-gray-400">{item.label}</dt>
                <dd className="font-numeric text-base font-semibold">{item.amount}</dd>
              </div>
            ))}
          </dl>
          <span className="-mt-2 text-center text-xs text-muted dark:text-gray-400">Pour 100 {product.package_unit === "ml" ? "ml" : "g"}</span>

          <div role="tablist" aria-label="Ajouter à" className="grid grid-cols-2 gap-1 rounded-full bg-warm-100 p-1 dark:bg-gray-800">
            <button type="button" role="tab" aria-selected={target === "stock"} onClick={() => setChoice({ id: product.id, target: "stock" })} className={tab(target === "stock")}>
              Au garde-manger
            </button>
            <button type="button" role="tab" aria-selected={target === "journal"} onClick={() => setChoice({ id: product.id, target: "journal" })} className={tab(target === "journal")}>
              Au journal
            </button>
          </div>

          {target === "stock" ? (
            <ScanStockForm key={`stock-${product.id}`} product={product} today={today} onDone={(message) => onDone(message, "stock")} />
          ) : (
            <ScanJournalForm key={`journal-${product.id}`} product={product} day={journalDay} nutritionComplete={nutritionComplete} onDone={(message) => onDone(message, "journal")} />
          )}
        </div>
      )}
    </BottomSheet>
  );
}
