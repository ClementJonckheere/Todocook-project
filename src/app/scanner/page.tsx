"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Camera, Search, X } from "lucide-react";
import { format, parseISO } from "date-fns";
import { fr } from "date-fns/locale";
import { journalDate } from "@/lib/food-journal";
import { apiUrl } from "@/lib/api";
import { useToday } from "@/lib/use-today";
import { ProductSheet, type ScannedProduct, type ScanTarget } from "@/components/scanner/ProductSheet";
import { Toast, type ToastAction } from "@/components/ui/Toast";

type CameraState = "off" | "starting" | "on" | "unavailable";

interface Html5QrcodeLike {
  start: (...args: unknown[]) => Promise<unknown>;
  stop: () => Promise<unknown>;
}

/**
 * Scanner : la caméra s'ouvre aussitôt ; le produit reconnu s'affiche dans un panneau qui suit
 * l'écran d'origine (journal → « Au journal », sinon « Au garde-manger »), puis le scan reprend.
 */
export default function ScannerPage() {
  const router = useRouter();
  const today = useToday();
  // Origine : /scanner?from=journal&date=AAAA-MM-JJ (lue après l'affichage, absente du rendu serveur)
  const [origin, setOrigin] = useState<{ target: ScanTarget; day: string | null; back?:string }>({ target: "stock", day: null });
  const [camera, setCamera] = useState<CameraState>("off");
  const [manual, setManual] = useState("");
  const [lookup, setLookup] = useState<{ state: "idle" | "searching" | "error"; message: string }>({ state: "idle", message: "" });
  const [product, setProduct] = useState<{ item: ScannedProduct; nutritionComplete: boolean } | null>(null);
  const [toast, setToast] = useState<{ message: string; actions: ToastAction[] } | null>(null);
  const scannerRef = useRef<Html5QrcodeLike | null>(null);
  const busyRef = useRef(false);
  const dismissToast = useCallback(() => setToast(null), []);

  useEffect(() => {
    const timer = setTimeout(() => {
      const params = new URLSearchParams(window.location.search);
      const day = params.get("date");
      const from=params.get("from");
      const back=from==="stock" ? "/garde-manger" : from==="courses" ? "/liste-courses" : "/dashboard";
      setOrigin({ back, target: params.get("from") === "journal" ? "journal" : "stock", day: journalDate(day) ? day : null });
    }, 0);
    return () => clearTimeout(timer);
  }, []);
  const journalDay = origin.day && origin.day <= today ? origin.day : today;

  const stopCamera = useCallback(async () => {
    const scanner = scannerRef.current;
    scannerRef.current = null;
    if (scanner) await scanner.stop().catch(() => undefined);
  }, []);

  const search = useCallback(async (code: string) => {
    const barcode = code.trim();
    if (!barcode || busyRef.current) return;
    busyRef.current = true;
    setLookup({ state: "searching", message: "" });
    try {
      const res = await fetch(apiUrl(`/api/scanner?barcode=${encodeURIComponent(barcode)}`));
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.product) {
        await stopCamera();
        setCamera((state) => (state === "on" ? "off" : state));
        setProduct({ item: data.product, nutritionComplete: data.nutrition_complete !== false });
        setLookup({ state: "idle", message: "" });
      } else {
        // 404 produit inconnu, 400 code invalide, 503 Open Food Facts injoignable…
        setLookup({ state: "error", message: data.error || "Produit introuvable pour ce code-barres." });
      }
    } catch {
      setLookup({ state: "error", message: "Recherche impossible. Vérifiez la connexion et réessayez." });
    } finally {
      busyRef.current = false;
    }
  }, [stopCamera]);

  const startCamera = useCallback(async () => {
    if (scannerRef.current) return;
    setCamera("starting");
    try {
      const { Html5Qrcode } = await import("html5-qrcode");
      const scanner = new Html5Qrcode("scanner-video") as unknown as Html5QrcodeLike;
      scannerRef.current = scanner;
      await scanner.start(
        { facingMode: "environment" },
        // Pas de cadre dessiné par la bibliothèque : celui de l'écran suffit, l'image entière est lue
        { fps: 10 },
        (decoded: string) => { search(decoded); },
        () => undefined
      );
      setCamera("on");
    } catch {
      scannerRef.current = null;
      setCamera("unavailable");
    }
  }, [search]);

  // Caméra ouverte dès l'arrivée sur l'écran ; coupée en le quittant
  useEffect(() => {
    const timer = setTimeout(() => { startCamera(); }, 0);
    return () => { clearTimeout(timer); stopCamera(); };
  }, [startCamera, stopCamera]);

  const closeSheet = () => {
    setProduct(null);
    if (camera !== "unavailable") startCamera();
  };

  const done = (message: string, target: ScanTarget) => {
    const href = target === "journal" ? `/journal-alimentaire?date=${journalDay}` : "/garde-manger";
    setToast({ message, actions: [{ label: target === "journal" ? "Journal" : "Stock", onClick: () => router.push(href) }] });
    setManual("");
    closeSheet();
  };

  const closeHref = origin.target === "journal" ? `/journal-alimentaire?date=${journalDay}` : origin.back ?? "/dashboard";

  return (
    <div className="min-h-screen bg-[#0E1411] px-5 pb-8 pt-12 text-white">
      <header className="flex items-center gap-3">
        <Link href={closeHref} aria-label="Fermer le scanner" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/15">
          <X size={20} aria-hidden="true" />
        </Link>
        <div className="flex min-w-0 flex-col">
          <h1 className="font-display text-2xl font-bold leading-tight">Scanner</h1>
          <span className="truncate text-[13px] text-warm-500">
            {origin.target === "journal"
              ? `Pour le journal du ${format(parseISO(journalDay), "d MMMM", { locale: fr })}`
              : "Au garde-manger ou au journal"}
          </span>
        </div>
      </header>
      <Link href="/tickets" className="mt-4 flex min-h-11 items-center justify-center rounded-full bg-white/15 font-semibold">Importer un ticket de caisse</Link>

      <div className="relative mt-6 aspect-[4/3] overflow-hidden rounded-[28px] bg-black">
        <div id="scanner-video" className="absolute inset-0 [&_video]:h-full [&_video]:w-full [&_video]:object-cover" />
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="h-[46%] w-[72%] rounded-3xl shadow-[0_0_0_2px_rgba(255,255,255,0.9),0_0_0_9999px_rgba(14,20,17,0.35)]">
            {camera === "on" && <div className="mx-auto mt-[calc(50%-1px)] h-0.5 w-[85%] animate-shimmer rounded-full bg-[#7FD6A4]" />}
          </div>
        </div>
        {camera !== "on" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center">
            {camera === "starting" ? (
              <span className="text-sm text-warm-400">Ouverture de la caméra…</span>
            ) : (
              <>
                <span className="max-w-[260px] text-sm text-warm-400">
                  {camera === "unavailable" ? "Caméra indisponible ou refusée. Vous pouvez saisir le code-barres ci-dessous." : "Caméra en pause."}
                </span>
                <button type="button" onClick={startCamera} className="flex h-11 items-center gap-2 rounded-full bg-white/15 px-4 text-sm font-semibold">
                  <Camera size={18} aria-hidden="true" /> {camera === "unavailable" ? "Réessayer" : "Reprendre le scan"}
                </button>
              </>
            )}
          </div>
        )}
      </div>

      <p role="status" className={`mt-4 min-h-5 text-center text-sm ${lookup.state === "error" ? "font-medium text-accent-300" : "text-warm-400"}`}>
        {lookup.state === "searching" ? "Recherche du produit…" : lookup.state === "error" ? lookup.message : camera === "on" ? "Visez le code-barres du produit" : ""}
      </p>

      <form
        className="mt-4 flex gap-2"
        onSubmit={(event) => { event.preventDefault(); search(manual); }}
      >
        <label className="flex h-12 flex-1 items-center gap-2.5 rounded-full bg-white/10 px-4 focus-within:ring-2 focus-within:ring-primary-300">
          <span className="sr-only">Code-barres</span>
          <input inputMode="numeric" autoComplete="off" value={manual} onChange={(event) => setManual(event.target.value.replace(/\D/g, "").slice(0, 14))}
            placeholder="Saisir le code-barres" className="flex-1 bg-transparent text-base outline-none placeholder:text-warm-500" />
        </label>
        <button type="submit" aria-label="Rechercher ce code-barres" disabled={manual.length < 8 || lookup.state === "searching"}
          className="flex h-12 w-12 items-center justify-center rounded-full bg-primary-500 disabled:opacity-50">
          <Search size={20} aria-hidden="true" />
        </button>
      </form>

      <ProductSheet
        product={product?.item ?? null}
        nutritionComplete={product?.nutritionComplete ?? true}
        initialTarget={origin.target}
        today={today}
        journalDay={journalDay}
        onClose={closeSheet}
        onDone={done}
      />
      <Toast message={toast?.message ?? null} actions={toast?.actions} onDismiss={dismissToast} duration={7000} />
    </div>
  );
}
