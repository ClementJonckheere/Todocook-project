import * as web from "@/lib/pending-moves";

// Stockage du navigateur simulé (le registre web s'appuie sur localStorage)
const memory = new Map<string, string>();
beforeAll(() => {
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => void memory.set(key, value),
    removeItem: (key: string) => void memory.delete(key),
  };
});
afterAll(() => { delete (globalThis as { localStorage?: unknown }).localStorage; });
beforeEach(() => memory.clear());

const move = (itemId: number, key: string) =>
  ({ itemId, key, request: `{"id":${itemId}}`, quantity: 40, to: "congelateur" as const, label: "40 g de Poulet" });

describe("déplacements en attente (fiche fermée puis rouverte)", () => {
  it("gardé jusqu'à la réponse du serveur, retrouvé par aliment", async () => {
    await web.savePendingMove(move(7, "a"));
    await web.savePendingMove(move(8, "b"));
    expect(await web.pendingMoveFor(7)).toMatchObject({ key: "a", quantity: 40, label: "40 g de Poulet" });
    await web.clearPendingMove("a");
    expect(await web.pendingMoveFor(7)).toBeNull();
    expect(await web.pendingMoveFor(8)).toMatchObject({ key: "b" });
  });

  it("un nouveau déplacement du même aliment remplace l'ancien ; les très anciens sont oubliés", async () => {
    await web.savePendingMove(move(7, "a"));
    await web.savePendingMove(move(7, "c"));
    expect(await web.pendingMoveFor(7)).toMatchObject({ key: "c" });
    memory.set("todocook_pending_moves", JSON.stringify([{ ...move(9, "old"), at: Date.now() - 8 * 24 * 3600 * 1000 }]));
    expect(await web.pendingMoveFor(9)).toBeNull();
  });

  it("garde la durée choisie et les dates ou types modifiés, pour relancer la même demande", async () => {
    const edit = { lots: [{ lot_id: 31, date_type: "ddm" as const }, { lot_id: 32, expires_at: "2026-12-20" }] };
    await web.savePendingMove({ ...move(7, "a"), months: 12, edit });
    expect(await web.pendingMoveFor(7)).toMatchObject({ quantity: 40, months: 12, edit });
  });

  it("stockage illisible ou absent : aucun déplacement en attente, sans erreur", async () => {
    memory.set("todocook_pending_moves", "{pas du json");
    expect(await web.pendingMoveFor(7)).toBeNull();
  });
});
