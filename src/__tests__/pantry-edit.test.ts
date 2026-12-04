import { moveKeyFor as webKey, pantryMoveEdit as webMove, pantrySaveBody as web, type EditableItem } from "@/lib/pantry-edit";
import { moveKeyFor as mobileKey, pantryMoveEdit as mobileMove, pantrySaveBody as mobile } from "../../mobile/src/lib/pantry-edit";

// Scénario signalé : 100 g en DDM et 400 g en DLC, dates passées ; la ligne affiche le premier lot (DDM)
const yaourt: EditableItem = {
  id: 7, quantity: 500, expires_at: "2026-12-01", date_type: "ddm",
  lots: [
    { id: 70, quantity: 100, expires_at: "2026-12-01", date_type: "ddm" },
    { id: 71, quantity: 400, expires_at: "2026-12-02", date_type: "dlc" },
  ],
};
const unchangedLots = { 70: { expires_at: "2026-12-01", date_type: "ddm" as const }, 71: { expires_at: "2026-12-02", date_type: "dlc" as const } };

describe.each([["web", web], ["mobile", mobile]])("fiche de l'aliment (%s) : requête envoyée", (_side, pantrySaveBody) => {
  it("une correction de stock n'envoie que la quantité, jamais le type de date", () => {
    expect(pantrySaveBody(yaourt, { quantity: 490, lots: unchangedLots })).toEqual({ id: 7, quantity: 490 });
  });

  it("changer le type d'un lot le désigne par son lot_id, sans toucher aux autres", () => {
    expect(pantrySaveBody(yaourt, { quantity: 500, lots: { ...unchangedLots, 71: { expires_at: "2026-12-02", date_type: "ddm" } } }))
      .toEqual({ id: 7, lots: [{ lot_id: 71, date_type: "ddm" }] });
  });

  it("type d'un lot, date d'un autre et quantité : une seule requête, enregistrée d'un bloc", () => {
    expect(pantrySaveBody(yaourt, { quantity: 450, lots: { 70: { expires_at: "2026-12-20", date_type: "ddm" }, 71: { expires_at: "2026-12-02", date_type: "ddm" } } }))
      .toEqual({ id: 7, quantity: 450, lots: [{ lot_id: 70, expires_at: "2026-12-20" }, { lot_id: 71, date_type: "ddm" }] });
  });

  it("rien de changé : aucune requête", () => {
    expect(pantrySaveBody(yaourt, { quantity: 500, lots: unchangedLots })).toBeNull();
  });

  it("un seul lot : seuls les champs modifiés de la ligne", () => {
    const lait: EditableItem = { id: 8, quantity: 1000, expires_at: "2026-12-10", date_type: "dlc", lots: [{ id: 80, quantity: 1000, expires_at: "2026-12-10", date_type: "dlc" }] };
    expect(pantrySaveBody(lait, { quantity: 900, expires_at: "2026-12-10", date_type: "dlc" })).toEqual({ id: 8, quantity: 900 });
    expect(pantrySaveBody(lait, { quantity: 1000, expires_at: "2026-12-10", date_type: "ddm" })).toEqual({ id: 8, date_type: "ddm" });
  });
});

describe.each([["web", webMove], ["mobile", mobileMove]])("fiche de l'aliment (%s) : modifications jointes à la congélation", (_side, pantryMoveEdit) => {
  it("seulement les dates et types modifiés, sans quantité ni identifiant", () => {
    expect(pantryMoveEdit(yaourt, { lots: { ...unchangedLots, 71: { expires_at: "2026-12-02", date_type: "ddm" } } }))
      .toEqual({ lots: [{ lot_id: 71, date_type: "ddm" }] });
    expect(pantryMoveEdit(yaourt, { lots: unchangedLots })).toBeUndefined();
  });

  it("un seul lot : la date ou le type de la ligne", () => {
    const lait: EditableItem = { id: 8, quantity: 1000, expires_at: "2026-12-10", date_type: null };
    expect(pantryMoveEdit(lait, { expires_at: "2026-12-10", date_type: "ddm" })).toEqual({ date_type: "ddm" });
  });
});

describe.each([["web", webKey], ["mobile", mobileKey]])("fiche de l'aliment (%s) : identifiant de congélation", (_side, moveKeyFor) => {
  it("gardé pour un nouvel essai de la même demande, renouvelé quand elle change", () => {
    let n = 0;
    const next = () => `cle-${++n}`;
    const first = moveKeyFor(null, { id: 7, quantity: 40, to: "congelateur" }, next);
    expect(first.key).toBe("cle-1");
    expect(moveKeyFor(first, { id: 7, quantity: 40, to: "congelateur" }, next)).toBe(first);
    expect(moveKeyFor(first, { id: 7, quantity: 50, to: "congelateur" }, next).key).toBe("cle-2");
  });
});
