import { pantrySaveBody as web, type EditableItem } from "@/lib/pantry-edit";
import { pantrySaveBody as mobile } from "../../mobile/src/lib/pantry-edit";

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
