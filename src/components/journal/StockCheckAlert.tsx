"use client";

import { Check } from "lucide-react";
import { STOCK_ERROR_TEXT, STOCK_ERROR_TITLE, WITHOUT_DEDUCTION_LABEL } from "@/lib/pantry-stock";

/** « Stock impossible à vérifier » : Réessayer, ou choix explicite de continuer sans retrait. */
export function StockCheckAlert({ withoutDeduction, onToggle, onRetry }: {
  withoutDeduction: boolean;
  onToggle: () => void;
  onRetry: () => void;
}) {
  return (
    <div role="alert" className="flex flex-col gap-2 rounded-2xl bg-accent-100 px-3.5 py-3 text-sm text-accent-800 dark:bg-accent-900/40 dark:text-accent-100">
      <p><span className="font-semibold">{STOCK_ERROR_TITLE}.</span> {STOCK_ERROR_TEXT}</p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <button type="button" onClick={onRetry} className="h-10 rounded-full bg-primary-500 px-4 text-sm font-semibold text-white">Réessayer</button>
        <button type="button" role="checkbox" aria-checked={withoutDeduction} onClick={onToggle} className="flex min-h-[44px] items-center gap-2 text-left">
          <span className={`flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-[7px] ${withoutDeduction ? "bg-primary-500 text-white" : "bg-white ring-[1.5px] ring-inset ring-warm-500 dark:bg-gray-900"}`}>
            {withoutDeduction && <Check size={14} strokeWidth={3} aria-hidden="true" />}
          </span>
          {WITHOUT_DEDUCTION_LABEL}
        </button>
      </div>
    </div>
  );
}
