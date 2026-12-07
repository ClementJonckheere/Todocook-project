// Copie de src/lib/request-id.ts
/**
 * Identifiant d'une écriture (ajout au garde-manger, aux courses…), réutilisé quand l'application renvoie
 * la même demande après une coupure : le serveur ne l'applique qu'une fois.
 */
export function newRequestId(): string {
  const bytes = new Uint8Array(16);
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Demande envoyée dont le résultat n'est pas confirmé : son identifiant et son contenu */
export interface PendingRequest {
  id: string;
  key: string;
}

/** Même contenu que la demande en attente : même identifiant ; sinon, nouvel identifiant */
export function requestFor(previous: PendingRequest | null, payload: unknown): PendingRequest {
  const key = JSON.stringify(payload);
  return previous?.key === key ? previous : { id: newRequestId(), key };
}

/** Passerelle en erreur : le serveur a pu enregistrer la demande sans que la réponse arrive */
export const isUnsureStatus = (status: number) => status === 502 || status === 503 || status === 504;
