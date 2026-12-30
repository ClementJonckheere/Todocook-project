"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowLeft, Users, RefreshCw, Copy } from "lucide-react";
import { apiUrl } from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";
import { inviteFragment, type Household } from "@/lib/household";

type Data = { previewToken?: string; home: Household; token?: string; invitationId?: number; preview?: { id: number; name: string } };
const card = "rounded-2xl bg-white p-5 shadow-sm dark:bg-gray-900 space-y-3";
const primary = "rounded-full bg-primary-600 px-4 py-3 text-sm font-bold text-white disabled:opacity-50";
const action = "py-2 text-sm font-semibold text-primary-700 dark:text-primary-300 underline";
const danger = "py-2 text-sm font-semibold text-red-700 dark:text-red-300";
const input = "w-full min-w-0 rounded-xl border bg-transparent px-3 py-3 text-base";

async function request(body?: Record<string, unknown>): Promise<Data> {
  const response = await fetch(apiUrl("/api/household"), {
    ...(body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    cache: "no-store", signal: AbortSignal.timeout(20000),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Foyer indisponible.");
  return result;
}

export default function HouseholdPage() {
  const { user } = useAuth();
  const [data, setData] = useState<Data | null>(null);
  const [link, setLink] = useState<{ id: number; url: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [revision, setRevision] = useState(0);
  const [child, setChild] = useState("");

  useEffect(() => {
    let active = true;
    const token = inviteFragment();
    request(token ? { action: "preview", token } : undefined)
      .then(result => { if (active) { setData({ ...result, previewToken: token }); setError(""); } })
      .catch(e => { if (active) setError(e.message || "Connexion interrompue."); });
    return () => { active = false; };
  }, [revision]);

  const home = data?.home;
  const me = home?.members.find(m => m.id === user?.id);
  const owner = me?.role === "owner";
  const refresh = () => { setData(null); setNotice(""); setError(""); setRevision(n => n + 1); };
  const cancel = () => { history.replaceState(null, "", "/foyer"); refresh(); };

  async function change(kind: string, fields = {}, message = "Modification enregistrée.") {
    if (busy || !home) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await request({ action: kind, home: home.id, ...fields });
      if (kind === "join") history.replaceState(null, "", "/foyer");
      if (kind === "profile") setChild("");
      if (result.home.id !== home.id) { setChild(""); setLink(null); }
      if (result.token && result.invitationId) {
        setLink({ id: result.invitationId, url: `${location.origin}/login#foyer=${result.token}` });
      }
      setData(result);
      setNotice(message);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Action non confirmée. Actualisez le foyer.");
      window.scrollTo({ top: 0 });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen space-y-4 px-4 pb-32 pt-8 text-ink dark:text-white">
      <header className="flex items-center justify-between gap-3">
        <Link href="/profile" aria-label="Retour au profil" className="p-2"><ArrowLeft /></Link>
        <h1 className="font-display text-xl font-bold">Mon foyer</h1>
        <button aria-label="Actualiser le foyer" disabled={busy} onClick={refresh} className="p-2"><RefreshCw size={20} /></button>
      </header>
      {error && <div role="alert" className="rounded-xl bg-amber-100 p-4 text-amber-950">
        {error} <button className="underline" onClick={cancel}>Revenir à mon foyer</button>
      </div>}
      {notice && <p role="status" className="text-sm font-semibold">{notice}</p>}
      {(!home || !me) && !error && <p>Chargement du foyer…</p>}
      {home && me && user && (data.preview ? (
        <section className={card}>
          <h2 className="break-words text-xl font-bold">Rejoindre « {data.preview.name} » ?</h2>
          <p>Vous êtes connecté avec le compte {user.email}. Les membres verront votre prénom.</p>
          <p className="text-sm">Votre foyer individuel et ses invitations seront remplacés. Vos recettes, stocks, courses et données personnelles resteront sur votre compte.</p>
          <div className="flex gap-4">
            <button disabled={busy} className={primary} onClick={() => change("join", { token: data.previewToken }, "Vous avez rejoint le foyer.")}>Rejoindre le foyer</button>
            <button disabled={busy} className={action} onClick={cancel}>Annuler</button>
          </div>
        </section>
      ) : (
        <fieldset disabled={busy} className="min-w-0 space-y-4 disabled:opacity-70">
          <section className="space-y-3 rounded-3xl bg-primary-700 p-5 text-white">
            <Users aria-hidden="true" />
            <h2 className="break-words font-display text-2xl font-bold">{home.name}</h2>
            <p>{home.members.length} compte{home.members.length > 1 ? "s" : ""} · {home.profiles.length} profil{home.profiles.length > 1 ? "s" : ""} sans compte</p>
            <p className="text-sm">Le foyer regroupe les membres. Pour le moment, les repas, les stocks et les courses restent individuels.</p>
            {owner && <details>
              <summary className="cursor-pointer text-sm font-bold">Renommer le foyer</summary>
              <form className="mt-3 flex gap-2" onSubmit={e => {
                e.preventDefault();
                change("rename", { name: new FormData(e.currentTarget).get("name") });
              }}>
                <input key={home.name} name="name" aria-label="Nom du foyer" className={input} defaultValue={home.name} required maxLength={60} />
                <button className="font-bold">Enregistrer</button>
              </form>
            </details>}
          </section>

          <section className={card}>
            <h2 className="font-bold">Membres</h2>
            {home.members.map(member => (
              <div key={member.id} className="border-t py-2">
                <p className="break-words font-semibold">{member.name}{member.id === me.id && " (vous)"}</p>
                <p className="text-sm">{member.role === "owner" ? "Propriétaire" : member.can_invite ? "Adulte · peut inviter" : "Adulte"}</p>
                {owner && member.id !== me.id && <details className="mt-2">
                  <summary className="cursor-pointer text-sm font-semibold">Gérer {member.name}</summary>
                  <div className="flex flex-col items-start">
                    <button className={action} onClick={() => change("permission", { id: member.id, allowed: !member.can_invite })}>
                      {member.can_invite ? "Retirer le droit d’inviter et révoquer ses liens" : "Autoriser à inviter"}
                    </button>
                    <button className={action} onClick={() => confirm(`Transférer la propriété à ${member.name} ? Vous deviendrez adulte et les liens en attente seront annulés.`) && change("transfer", { id: member.id })}>Transférer la propriété</button>
                    <button className={danger} onClick={() => confirm(`Retirer ${member.name} ? Son compte et ses données seront conservés.`) && change("remove", { id: member.id })}>Retirer du foyer</button>
                  </div>
                </details>}
              </div>
            ))}
          </section>

          {(owner || me.can_invite) && <section className={card}>
            <h2 className="font-bold">Inviter un adulte</h2>
            <p className="text-sm">Lien à usage unique, valable 48 h. Partagez-le en privé avec une seule personne.</p>
            <button className={primary} onClick={() => change("invite", {}, "Lien créé. Copiez-le avant de quitter la page.")}>Créer un lien</button>
            {home.invitations.map(invite => (
              <div key={invite.id} className="border-t pt-3 text-sm">
                {link?.id === invite.id && <>
                  <input aria-label="Lien d’invitation" readOnly value={link.url} onFocus={e => e.target.select()} className={input} />
                  <button className={action + " flex items-center gap-2"} onClick={async () => {
                    try { await navigator.clipboard.writeText(link.url); setNotice("Lien copié."); }
                    catch { setNotice("Sélectionnez le lien pour le copier manuellement."); }
                  }}><Copy size={16}/> Copier le lien</button>
                </>}
                <p>Lien nº {invite.id} · expire le {new Date(invite.expires_at).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })}</p>
                <button className={danger} onClick={() => change("revoke", { id: invite.id }, "Lien révoqué.")}>Révoquer le lien</button>
              </div>
            ))}
          </section>}

          <section className={card}>
            <h2 className="font-bold">Profils sans compte</h2>
            <p className="text-sm">Pour un enfant ou un proche sans téléphone. Seul le prénom est visible dans le foyer.</p>
            {home.profiles.map(profile => (
              <div className="flex items-center justify-between gap-2" key={profile.id}>
                <span className="break-all">{profile.name}</span>
                {owner && <button className={danger} onClick={() => confirm(`Supprimer le profil de ${profile.name} ?`) && change("removeProfile", { id: profile.id })}>Supprimer</button>}
              </div>
            ))}
            {owner && <form className="flex gap-2" onSubmit={e => { e.preventDefault(); change("profile", { name: child }); }}>
              <input aria-label="Prénom du profil" placeholder="Prénom" className={input} required maxLength={40} value={child} onChange={e => setChild(e.target.value)} />
              <button className={primary} disabled={!child.trim()}>Ajouter</button>
            </form>}
          </section>
          {owner ? (
            <button className={danger} onClick={() => confirm("Dissoudre ce foyer ? Les profils sans compte et les liens seront supprimés. Chacun retrouvera un foyer individuel avec ses données personnelles.") && change("dissolve", {}, "Foyer dissous.")}>Dissoudre le foyer</button>
          ) : (
            <button className={danger} onClick={() => confirm("Quitter le foyer et retrouver un foyer individuel ? Vos données personnelles seront conservées.") && change("leave", {}, "Vous avez quitté le foyer.")}>Quitter le foyer</button>
          )}
        </fieldset>
      ))}
    </div>
  );
}
