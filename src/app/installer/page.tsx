"use client";

import Image from "next/image";
import Link from "next/link";
import { CheckCircle2, Copy, Download, Share } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { clearPrompt, getPrompt, subscribePrompt, installUrl, mobilePlatform, type Platform } from "@/lib/install";
import { useAuth } from "@/contexts/AuthContext";

const instructions = {
  ios: [
    <>Ouvrez ce lien dans <strong>Safari</strong>.</>,
    <>Touchez <Share className="inline align-text-bottom" size={18} aria-hidden /> <strong>Partager</strong>, dans le menu ou la barre d’outils.</>,
    <>Choisissez <strong>Sur l’écran d’accueil</strong>. Si nécessaire, utilisez « Modifier les actions ».</>,
    <>Activez <strong>Ouvrir comme app web</strong> si proposé, puis touchez <strong>Ajouter</strong>.</>,
  ],
  android: [
    <>Ouvrez ce lien dans <strong>Chrome</strong>.</>,
    <>Touchez le menu <strong>⋮</strong>, puis <strong>Ajouter à l’écran d’accueil</strong> ou « Installer et créer un raccourci ».</>,
    <>Choisissez <strong>Installer</strong> et confirmez sur votre téléphone.</>,
  ],
};

export default function InstallPage() {
  const { user } = useAuth();
  const [platform, setPlatform] = useState<Platform>("ios");
  const [device, setDevice] = useState<Platform | null>(null);
  const [url, setUrl] = useState("");
  const [secure, setSecure] = useState(true);
  const [installed, setInstalled] = useState(false);
  const prompt = useSyncExternalStore(subscribePrompt, getPrompt, () => null);
  const [feedback, setFeedback] = useState("");
  const [shareStatus, setShareStatus] = useState("");
  const [canShare, setCanShare] = useState(false);

  useEffect(() => {
    const current = mobilePlatform(navigator.userAgent, navigator.maxTouchPoints);
    const mode = window.matchMedia("(display-mode: standalone)");
    const detect = () => setInstalled(mode.matches || !!(navigator as Navigator & { standalone?: boolean }).standalone);
    const done = () => setInstalled(true);
    window.addEventListener("appinstalled", done);
    mode.addEventListener("change", detect);
    // Initialisation après hydratation, les informations du téléphone sont locales.
    initializeDevice();
    function initializeDevice() {
      detect();
      setDevice(current);
      setPlatform(current ?? "ios");
      setSecure(window.isSecureContext);
      setUrl(installUrl(window.location.href));
      setCanShare(typeof navigator.share === "function");
    }
    return () => {
      window.removeEventListener("appinstalled", done);
      mode.removeEventListener("change", detect);
    };
  }, []);

  async function install() {
    if (!prompt) return;
    clearPrompt();
    try {
      await prompt.prompt();
      setFeedback((await prompt.userChoice).outcome === "accepted"
        ? "Installation demandée. Cherchez l’icône TodoCook sur votre téléphone."
        : "Installation annulée. Vous pouvez réessayer depuis le menu de Chrome.");
    } catch {
      setFeedback("Utilisez le menu de Chrome pour terminer l’installation.");
    }
  }

  async function share(native: boolean) {
    setShareStatus("");
    try {
      if (native) await navigator.share({ title: "Installer TodoCook", url });
      else {
        await navigator.clipboard.writeText(url);
        setShareStatus("Lien copié.");
      }
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") return;
      setShareStatus("Sélectionnez le lien ci-dessous pour le copier.");
    }
  }

  return (
    <div className="px-5 py-8 text-center">
      <Image src="/apple-touch-icon.png" unoptimized width={76} height={76} className="mx-auto rounded-2xl shadow-sm" alt="" />
      <h1 className="mt-4 text-2xl font-bold">{installed ? "TodoCook est installé" : "Installer TodoCook"}</h1>
      {installed ? <CheckCircle2 className="mx-auto mt-3 text-primary-500" aria-hidden /> : <>
        <p className="mt-2 text-sm">Retrouvez les repas et les courses du foyer depuis votre écran d’accueil.</p>
        {!secure && <p role="alert" className="mt-4 rounded-xl bg-amber-100 p-3 text-amber-950">Ouvrez le lien sécurisé HTTPS de TodoCook pour installer l’application.</p>}
        {url && !device && <p className="mt-3 text-sm">Envoyez le lien ci-dessous à votre téléphone, puis suivez ces étapes.</p>}
        <section className="my-5 rounded-3xl bg-white p-4 text-left shadow-sm dark:bg-gray-800">
          <div className="flex rounded-2xl bg-gray-100 p-1 dark:bg-gray-900" role="group" aria-label="Téléphone">
            {(["ios", "android"] as const).map(os => (
              <button key={os} aria-pressed={os === platform} onClick={() => setPlatform(os)}
                className="min-h-11 flex-1 rounded-xl font-semibold aria-pressed:bg-primary-600 aria-pressed:text-white">
                {os === "ios" ? "iPhone / iPad" : "Android"}
              </button>
            ))}
          </div>
          {platform === "android" && <>
            {secure && prompt && <button onClick={install} className="mt-4 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary-600 font-bold text-white"><Download size={18} /> Installer sur Android</button>}
            <p role="status" className="mt-3 text-sm">{feedback}</p>
          </>}
          <ol className="space-y-4 py-4">
            {instructions[platform].map((step, i) => <li key={i} className="flex gap-3 text-sm leading-6">
              <span className="h-6 w-6 shrink-0 rounded-full bg-primary-50 text-center font-bold text-primary-700">{i+1}</span>
              <span>{step}</span>
            </li>)}
          </ol>
          <p className="border-t pt-3 text-sm">Ouvrez ensuite l’icône TodoCook et connectez-vous à votre compte.</p>
        </section>
      </>}
      <Link href={user ? "/dashboard" : "/login"} className="my-4 inline-block font-semibold underline underline-offset-4">
        {installed ? "Ouvrir TodoCook" : "Continuer dans le navigateur"}
      </Link>
      {url && secure && <section className="mt-3 rounded-2xl bg-primary-50 p-4 text-primary-900 dark:bg-gray-800 dark:text-white">
        <h2 className="font-bold">Partager le lien d’installation</h2>
        <p className="mt-1 text-sm">Pour rejoindre votre foyer, il faut aussi une invitation depuis « Mon foyer ».</p>
        <div className="mt-2 flex flex-wrap justify-center gap-4">
          {canShare && <button onClick={() => share(true)} className="flex min-h-11 items-center gap-2 font-semibold"><Share size={17} />Partager</button>}
          <button onClick={() => share(false)} className="flex min-h-11 items-center gap-2 font-semibold"><Copy size={17} />Copier le lien</button>
        </div>
        <p role="status" className="text-sm">{shareStatus}</p>
        <p className="select-all break-all text-sm">{url}</p>
      </section>}
    </div>
  );
}
