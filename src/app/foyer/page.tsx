"use client";

import { useKitchenRevision } from "@/lib/use-kitchen-sync";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowLeft, Users, RefreshCw, Copy } from "lucide-react";
import { apiUrl } from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";
import { inviteFragment, type Household } from "@/lib/household";
import { timeoutSignal } from "@/lib/abort";

type Data = { delivery?: "sent" | "unconfirmed"; previewToken?: string; home: Household; token?: string; invitationId?: number; preview?: { id: number; name: string } };
const card = "rounded-2xl bg-white p-5 shadow-sm dark:bg-gray-900 space-y-3";
const primary = "rounded-full bg-primary-600 px-4 py-3 text-sm font-bold text-white disabled:opacity-50";
const action = "py-2 text-sm font-semibold text-primary-700 dark:text-primary-300 underline";
const danger = "py-2 text-sm font-semibold text-red-700 dark:text-red-300";
const input = "w-full min-w-0 rounded-xl border bg-transparent px-3 py-3 text-base";
/** Portions habituelles proposées pour un profil sans compte */
const SHARES = [0.5, 0.75, 1, 1.5, 2];
const shareLabel = (value: number) => `${value === 0.5 ? "½" : value === 0.75 ? "¾" : value.toLocaleString("fr-FR")} portion${value > 1 ? "s" : ""}`;

async function request(body?: Record<string, unknown>): Promise<Data> {
  const response = await fetch(apiUrl("/api/household"), {
    ...(body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    cache: "no-store", signal: timeoutSignal(20000),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Foyer indisponible.");
  return result;
}

export default function HouseholdPage() {
  const { user, refreshUser } = useAuth();
  const [data, setData] = useState<Data | null>(null);
  const [link, setLink] = useState<{ id: number; url: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [inviteNotice, setInviteNotice] = useState("");
  const [revision, setRevision] = useState(0);
  const [email, setEmail] = useState("");
  const [child, setChild] = useState("");
  const [childShare, setChildShare] = useState(1);

  const live = useKitchenRevision("home", busy);
  useEffect(() => {
    let active = true;
    const token = inviteFragment();
    request(token ? { action: "preview", token } : undefined)
      .then(result => { if (active) { setData({ ...result, previewToken: token }); setError(""); } })
      .catch(e => { if (active) setError(e.message || "Connexion interrompue."); });
    return () => { active = false; };
  }, [revision, live]);

  const home = data?.home;
  const me = home?.members.find(m => m.id === user?.id);
  const owner = me?.role === "owner";
  const refresh = () => { setData(null); setInviteNotice(""); setNotice(""); setError(""); setRevision(n => n + 1); };
  const cancel = () => { history.replaceState(null, "", "/foyer"); refresh(); };

  async function change(kind: string, fields = {}, message = "Modification enregistrée.") {
    if (busy || !home) return;
    setBusy(true);
    setError("");
    setNotice("");
    setInviteNotice("");
    try {
      const result = await request({ action: kind, home: home.id, ...fields });
      if (kind === "join") history.replaceState(null, "", "/foyer");
      if (kind === "profile") { setChild(""); setChildShare(1); }
      if (result.home.id !== home.id) { setChild(""); setLink(null); await refreshUser(); }
      if (result.token && result.invitationId) {
        setLink({ id: result.invitationId, url: `${location.origin}/login#foyer=${result.token}` });
      }
      setData(result);
      if (result.delivery) setEmail("");
      if (result.delivery==="sent") setLink(null);
      if (kind === "invite" || kind === "revoke") setInviteNotice(result.delivery==="sent" ? "Invitation envoyée à "+email.trim()+"."
        : result.delivery==="unconfirmed" ? "Envoi non confirmé. Copiez le lien ci-dessous et transmettez-le à "+email.trim()+"."
        : message);
      else setNotice(message);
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
      {notice && <p role="status" className="break-words text-sm font-semibold">{notice}</p>}
      {(!home || !me) && !error && <p>Chargement du foyer…</p>}
      {home && me && user && (data.preview ? (
        <section className={card}>
          <h2 className="break-words text-xl font-bold">Rejoindre « {data.preview.name} » ?</h2>
          <p>Vous êtes connecté avec le compte {user.email}. Les membres verront votre prénom.</p>
          <p className="text-sm">Votre stock et vos listes actuels seront mis de côté jusqu’à votre départ. Vos liens seront révoqués. Vous partagerez les repas du planning familial, le stock, les courses et les pense-bêtes. Vos données nutritionnelles resteront privées.</p>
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
            <p className="text-sm">Les repas du foyer, le stock, les courses et les pense-bêtes sont partagés. Les repas personnels, le journal et les objectifs restent privés.</p>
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
            <p className="text-sm">La personne invitée pourra consulter et modifier le planning familial, le garde-manger et les listes de courses.</p>
            <form className="space-y-2" onSubmit={event=>{
              event.preventDefault();
              void change("invite",{email:email.trim()});
            }}>
              <label className="block text-sm font-semibold" htmlFor="invite-email">Adresse e-mail</label>
              <input id="invite-email" className={input} type="email" autoComplete="off" autoCapitalize="none"
                placeholder="prenom@exemple.fr" required maxLength={254} value={email} onChange={event=>setEmail(event.target.value)}/>
              <button type="submit" className={primary+" w-full"} disabled={!email.trim()}>Envoyer l’invitation</button>
              <p className="text-xs">Lien à usage unique, valable 48 h. Le compte doit utiliser l’adresse invitée.</p>
            </form>
            <button type="button" className={action} onClick={() => change("invite", {}, "Lien créé. Copiez-le avant de quitter la page.")}>Créer un lien sans adresse e-mail</button>
            {inviteNotice && <p role="status" className="break-words text-sm font-semibold">{inviteNotice}</p>}
            {home.invitations.map(invite => (
              <div key={invite.id} className="border-t pt-3 text-sm">
                {link?.id === invite.id && <>
                  <input aria-label="Lien d’invitation" readOnly value={link.url} onFocus={e => e.target.select()} className={input} />
                  <button className={action + " flex items-center gap-2"} onClick={async () => {
                    try { await navigator.clipboard.writeText(link.url); setInviteNotice("Lien copié."); }
                    catch { setInviteNotice("Sélectionnez le lien pour le copier manuellement."); }
                  }}><Copy size={16}/> Copier le lien</button>
                </>}
                <p>Lien nº {invite.id} · expire le {new Date(invite.expires_at).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })}</p>
                <button className={danger} onClick={() => change("revoke", { id: invite.id }, "Lien révoqué.")}>Révoquer le lien</button>
              </div>
            ))}
          </section>}

          <section className={card}>
            <h2 className="font-bold">Profils sans compte</h2>
            <p className="text-sm">Pour un enfant ou un proche sans téléphone. Seul le prénom est visible dans le foyer. La portion habituelle est proposée quand un repas du foyer est prévu.</p>
            {home.profiles.map(profile => (
              <div className="flex items-center justify-between gap-2" key={profile.id}>
                <span className="break-all">{profile.name}</span>
                {owner ? (
                  <select aria-label={`Portion habituelle de ${profile.name}`} className="ml-auto rounded-lg border bg-transparent p-1 text-sm" disabled={busy}
                    value={String(profile.portions)} onChange={e => change("profilePortions", { id: profile.id, portions: Number(e.target.value) }, "Portion habituelle enregistrée.")}>
                    {SHARES.map(value => <option key={value} value={String(value)}>{shareLabel(value)}</option>)}
                  </select>
                ) : <span className="ml-auto text-sm">{shareLabel(Number(profile.portions))}</span>}
                {owner && <button className={danger} onClick={() => confirm(`Supprimer le profil de ${profile.name} ?`) && change("removeProfile", { id: profile.id })}>Supprimer</button>}
              </div>
            ))}
            {owner && <form className="flex gap-2" onSubmit={e => { e.preventDefault(); change("profile", { name: child, portions: childShare }); }}>
              <input aria-label="Prénom du profil" placeholder="Prénom" className={input} required maxLength={40} value={child} onChange={e => setChild(e.target.value)} />
              <select aria-label="Portion habituelle du nouveau profil" className="rounded-lg border bg-transparent p-1 text-sm" value={String(childShare)} onChange={e => setChildShare(Number(e.target.value))}>
                {SHARES.map(value => <option key={value} value={String(value)}>{shareLabel(value)}</option>)}
              </select>
              <button className={primary} disabled={!child.trim()}>Ajouter</button>
            </form>}
          </section>
          <section className={card}>
            <h2 className="font-bold">Cuisine du foyer</h2>
            <div className="flex flex-wrap gap-x-4">
              <Link className={action} href="/calendrier">Planning familial</Link>
              <Link className={action} href="/garde-manger">Stock et plats préparés</Link>
              <Link className={action} href="/liste-courses">Courses</Link>
              <Link className={action} href="/pense-bete">Pense-bêtes</Link>
              <Link className={action} href="/mes-recettes">Recettes du foyer</Link>
            </div>
            <p className="text-sm">Les plats issus des recettes publiques ou partagées sont accessibles à tous les membres. Dans Mes recettes, choisissez les recettes privées à partager.</p>
          </section>
          {owner && home.members.length === 1 && !home.profiles.length && home.archives.map(archive => (
            <button key={archive.id} className={action} onClick={() => confirm("Mettre de côté la cuisine actuelle, révoquer ses liens et retrouver cette ancienne cuisine ?") && change("restore", { id: archive.id })}>
              Retrouver ma cuisine « {archive.name} » nº {archive.id}
            </button>
          ))}
          {owner ? (
            <button className={danger} onClick={() => confirm("Dissoudre ce foyer ? Les profils sans compte et les liens seront supprimés. Vous garderez la cuisine commune. Les autres membres retrouveront leur espace individuel.") && change("dissolve", {}, "Foyer dissous.")}>Dissoudre le foyer</button>
          ) : (
            <button className={danger} onClick={() => confirm("Quitter le foyer et retrouver un foyer individuel ? Les achats communs restent dans le foyer. Vous retrouverez votre espace individuel.") && change("leave", {}, "Vous avez quitté le foyer.")}>Quitter le foyer</button>
          )}
        </fieldset>
      ))}
    </div>
  );
}
