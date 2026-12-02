"use client";

import { useEffect } from "react";

export interface ToastAction {
  label: string;
  onClick: () => void;
}

/**
 * Confirmation flottante au-dessus de la barre d'onglets (« 1 portion enregistrée · Modifier · Annuler »).
 * Disparaît seule après quelques secondes ; annoncée aux lecteurs d'écran.
 */
export function Toast({ message, detail, actions = [], onDismiss, duration = 6000 }: {
  message: string | null;
  detail?: string;
  actions?: ToastAction[];
  onDismiss: () => void;
  duration?: number;
}) {
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(onDismiss, duration);
    return () => clearTimeout(timer);
  }, [message, duration, onDismiss]);

  if (!message) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 z-[55] px-4" style={{ bottom: "calc(max(12px, env(safe-area-inset-bottom, 0px)) + 76px)" }}>
      <div role="status" className="pointer-events-auto mx-auto flex max-w-lg animate-slide-up items-center gap-1 rounded-[18px] bg-ink py-2 pl-[18px] pr-2 text-white shadow-float ring-1 ring-white/15">
        <div className="flex min-w-0 flex-1 flex-col py-1">
          <span className="text-sm font-medium">{message}</span>
          {detail && <span className="truncate text-xs text-warm-500">{detail}</span>}
        </div>
        {actions.map((action) => (
          <button
            key={action.label}
            type="button"
            onClick={() => { action.onClick(); onDismiss(); }}
            className="h-10 shrink-0 rounded-full px-3 text-sm font-semibold text-primary-200 hover:bg-white/10"
          >
            {action.label}
          </button>
        ))}
      </div>
    </div>
  );
}
