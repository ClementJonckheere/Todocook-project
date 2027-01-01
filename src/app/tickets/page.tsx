"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowUp, Camera, Check, Copy, FileText, Images, ReceiptText, ShieldCheck, X } from "lucide-react";
import { fileIssue, isPdf, joinPages } from "@/lib/receipt";
import { readReceipt } from "@/lib/read-receipt";
import { ReceiptBudget } from "@/components/shopping/ReceiptBudget";

const primary = "flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-primary-600 px-4 font-semibold text-white disabled:opacity-50";
const panel = "rounded-3xl bg-white p-5 shadow-sm dark:bg-gray-800";
const choices = [
  { title: "Photographier le ticket", detail: "Ticket papier, à plat et bien éclairé", icon: Camera, accept: "image/*" },
  { title: "Photos ou captures", detail: "Jusqu’à 6 images de tickets", icon: Images, accept: "image/jpeg,image/png,image/webp,image/heic,image/heif" },
  { title: "Ouvrir un PDF", detail: "Ticket reçu par e-mail ou téléchargé", icon: FileText, accept: "application/pdf,.pdf" },
];

export default function TicketPage() {
  const [files, setFiles] = useState<File[]>([]);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ pages: string[]; usedOcr: boolean } | null>(null);
  const [text, setText] = useState("");
  const [forceOcr, setForceOcr] = useState(false);
  const [trim, setTrim] = useState(false);
  const [copied, setCopied] = useState(false);
  const active = useRef<AbortController | null>(null);
  const editing = useRef<HTMLTextAreaElement>(null);
  const busy = !!status;
  const merged = result && joinPages(result.pages, trim);
  useEffect(() => () => active.current?.abort(), []);

  function select(next: File[]) {
    const issue = next.length ? fileIssue(next) : null;
    setError(issue ?? "");
    if (!issue) { setFiles(next); setForceOcr(false); }
  }
  async function run() {
    if (active.current || fileIssue(files)) return;
    const job = new AbortController();
    active.current = job;
    setStatus("Préparation du ticket…");
    setError("");
    const timeout = setTimeout(() => {
      if (active.current !== job) return;
      cancel();
      setError("Lecture trop longue. Réessayez avec moins de pages ou une image recadrée.");
    }, 180000);
    job.signal.addEventListener("abort", () => clearTimeout(timeout), { once: true });
    try {
      const data = await readReceipt(files, job.signal, label => {
        if (!job.signal.aborted) setStatus(label);
      }, forceOcr);
      if (job.signal.aborted) return;
      setText(joinPages(data.pages, false).text);
      setResult(data);
      setFiles([]);
      setForceOcr(false);
      setTrim(false);
      setCopied(false);
    } catch (e) {
      if (!job.signal.aborted) setError(e instanceof Error ? e.message : "Lecture impossible.");
    } finally {
      clearTimeout(timeout);
      if (active.current === job) {
        active.current = null;
        setStatus("");
      }
    }
  }
  function cancel() {
    active.current?.abort();
    active.current = null;
    setStatus("");
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setError("");
    } catch {
      editing.current?.select();
      setError("Copiez le texte sélectionné avec le menu de votre appareil.");
    }
  }
  return (
    <div className="space-y-5 px-5 pb-32 pt-8">
      <Link href="/liste-courses" className="inline-flex items-center gap-2 text-sm font-semibold"><ArrowLeft size={18} /> Liste de courses</Link>
      <header className="flex items-center gap-3">
        <span className="rounded-2xl bg-primary-100 p-3 text-primary-700"><ReceiptText size={28} /></span>
        <h1 className="font-display text-2xl font-bold">{result ? "Vérifier le ticket" : "Importer un ticket"}</h1>
      </header>
      {error && <p role="alert" className="rounded-xl bg-amber-100 p-3 text-sm text-amber-950">{error}</p>}
      <Link href="/budget" className="inline-flex min-h-11 items-center font-semibold underline">Budget du foyer et évolution des prix</Link>
      <ReceiptBudget text={result ? text : ""} />
      {result && merged ? <section className={panel + " space-y-4"}>
        <p className="text-sm">{result.usedOcr ? "Reconnaissance de caractères" : "Texte extrait du PDF"} · {result.pages.length} page(s)</p>
        {result.pages.some(p => !p) && <p role="alert">Pages illisibles ou vides · {result.pages.flatMap((p,i) => p ? [] : [i+1]).join(", ")}</p>}
        {merged.overlaps > 0 && <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1 accent-primary-600" checked={trim} disabled={text !== merged.text}
            onChange={e => { setTrim(e.target.checked); setText(joinPages(result.pages, e.target.checked).text); setCopied(false); }} />
          Retirer les {merged.overlaps} lignes répétées entre les pages avant de corriger le texte
        </label>}
        <label className="block text-sm font-semibold">Texte du ticket
          <textarea ref={editing} value={text} onChange={e => { setText(e.target.value); setCopied(false); }}
            className="mt-2 block h-72 w-full rounded-xl border border-primary-200 bg-transparent p-3 font-mono text-base font-normal" spellCheck={false} />
        </label>
        <p className="text-sm">Vérifiez les libellés, les quantités et les prix. Copiez le texte pour le conserver avant de quitter cette page.</p>
        <button className={primary} onClick={copy} disabled={!text.trim()}>{copied ? <Check /> : <Copy size={18} />}{copied ? "Texte copié" : "Copier le texte"}</button>
        <button className="w-full py-2 font-semibold" onClick={() => {
          if (text && !confirm("Effacer ce ticket et ses corrections ?")) return;
          setResult(null); setText(""); setError("");
        }}>Effacer et recommencer</button>
      </section> : <>
        {!busy && <section className={panel + " divide-y dark:divide-gray-700"}>
          {choices.map(({ title, detail, icon: Icon, accept }, i) => (
            <label key={title} className="flex cursor-pointer items-center gap-4 py-4 first:pt-0 last:pb-0 focus-within:ring-2">
              <Icon className="shrink-0 text-primary-500 dark:text-primary-300" />
              <span><span className="block font-semibold">{title}</span><span className="text-sm text-gray-600 dark:text-gray-300">{detail}</span></span>
              <input aria-label={title} className="sr-only" type="file" accept={accept} capture={i === 0 ? "environment" : undefined} multiple={i === 1}
                onChange={e => {
                  const picked = Array.from(e.target.files ?? []);
                  if (picked.length) select(i === 2 || files.some(isPdf) ? picked : [...files, ...picked]);
                  e.target.value = "";
                }} />
            </label>
          ))}
        </section>}
        {!!files.length && <section className={panel + " space-y-3"}>
          <h2 className="font-bold">{busy ? "Lecture en cours" : "Ordre de lecture"}</h2>
          {files.map((f,i) => <div key={i} className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-sm">{i + 1}. {f.name}</span>
            {!busy && <>
              {i > 0 && <button className="p-3" aria-label={"Remonter " + f.name} onClick={() => {
                const next = [...files];
                [next[i-1], next[i]] = [next[i], next[i-1]];
                select(next);
              }}><ArrowUp size={18} /></button>}
              <button className="p-3" aria-label={"Retirer " + f.name} onClick={() => select(files.filter((_, n) => n !== i))}><X size={18} /></button>
            </>}
          </div>)}
          {!busy && isPdf(files[0]) && <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1 accent-primary-600" checked={forceOcr} onChange={e => setForceOcr(e.target.checked)} />
            Lire chaque page comme une image si des articles manquent dans le PDF
          </label>}
          {busy ? <><p role="status">{status}</p><button className="w-full py-3 font-semibold" onClick={cancel}>Annuler</button></>
            : <button className={primary} onClick={run}>Lire le ticket</button>}
        </section>}
        <p className="text-sm">Images ou un PDF de 8 pages maximum · 15 Mo par fichier et 30 Mo au total.</p>
      </>}
      <p className="flex gap-2 text-sm"><ShieldCheck size={20} className="shrink-0" />Les fichiers et le texte brut restent sur cet appareil. Le stock change uniquement après confirmation du rangement.</p>
    </div>
  );
}
