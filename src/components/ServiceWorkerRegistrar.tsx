"use client";

import { useEffect, useState } from "react";
import { capturePrompt, clearPrompt } from "@/lib/install";

export function ServiceWorkerRegistrar() {
  const [updated, setUpdated] = useState(false);
  useEffect(() => {
    window.addEventListener("beforeinstallprompt", capturePrompt);
    window.addEventListener("appinstalled", clearPrompt);
    const sw = navigator.serviceWorker;
    let controlled = !!sw?.controller;
    let lastCheck = Date.now();
    function changed() {
      if (controlled && sw.controller) setUpdated(true);
      controlled = !!sw.controller;
    }
    function check() {
      if (!sw || document.hidden || !navigator.onLine || Date.now() - lastCheck < 3600000) return;
      lastCheck = Date.now();
      void sw.getRegistration().then(reg => reg?.update()).catch(() => undefined);
    }
    sw?.addEventListener("controllerchange", changed);
    void sw?.register("/sw.js", { updateViaCache: "none" })
      .catch(err => console.error("Service worker indisponible", err));
    document.addEventListener("visibilitychange", check);
    window.addEventListener("online", check);
    return () => {
      window.removeEventListener("beforeinstallprompt", capturePrompt);
      window.removeEventListener("appinstalled", clearPrompt);
      sw?.removeEventListener("controllerchange", changed);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("online", check);
    };
  }, []);

  if (!updated) return null;
  return (
    <aside role="status" className="fixed inset-x-4 top-[max(1rem,env(safe-area-inset-top))] z-[100] mx-auto max-w-md rounded-2xl bg-primary-800 p-4 text-white shadow-xl">
      <p>TodoCook a été mis à jour. Enregistrez vos modifications avant de recharger.</p>
      <div className="mt-2 flex justify-end gap-6 font-semibold">
        <button className="min-h-11" onClick={() => setUpdated(false)}>Plus tard</button>
        <button className="min-h-11" onClick={() => window.location.reload()}>Recharger</button>
      </div>
    </aside>
  );
}
