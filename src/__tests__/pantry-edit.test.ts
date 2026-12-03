import { pantrySaveRequests as web, type EditableItem } from "@/lib/pantry-edit";
import { pantrySaveRequests as mobile } from "../../mobile/src/lib/pantry-edit";

// Scénario signalé : 100 g en DDM et 400 g en DLC, dates passées ; la ligne affiche le premier lot (DDM)
const yaourt: EditableItem = {
  id: 7, quantity: 500, expires_at: "2026-12-01", date_type: "ddm",
  lots: [
    { id: 70, quantity: 100, expires_at: "2026-12-01", date_type: "ddm" },
    { id: 71, quantity: 400, expires_at: "2026-12-02", date_type: "dlc" },
  ],
};
const unchangedLots = { 70: { expires_at: "2026-12-01", date_type: "ddm" as const }, 71: { expires_at: "2026-12-02", date_type: "dlc" as const } };

describe.each([["web", web], ["mobile", mobile]])("fiche de l'aliment (%s) : requêtes envoyées", (_side, pantrySaveRequests) => {
  it("une correction de stock n'envoie que la quantité, jamais le type de date", () => {
    expect(pantrySaveRequests(yaourt, { quantity: 490, lots: unchangedLots })).toEqual([{ id: 7, quantity: 490 }]);
  });

  it("changer le type d'un lot vise ce lot (lot_id), sans toucher aux autres", () => {
    expect(pantrySaveRequests(yaourt, { quantity: 500, lots: { ...unchangedLots, 71: { expires_at: "2026-12-02", date_type: "ddm" } } }))
      .toEqual([{ id: 7, lot_id: 71, date_type: "ddm" }]);
  });

  it("date d'un lot et quantité : la date d'abord, puis la quantité seule", () => {
    expect(pantrySaveRequests(yaourt, { quantity: 450, lots: { ...unchangedLots, 70: { expires_at: "2026-12-20", date_type: "ddm" } } }))
      .toEqual([{ id: 7, lot_id: 70, expires_at: "2026-12-20" }, { id: 7, quantity: 450 }]);
  });

  it("rien de changé : aucune requête", () => {
    expect(pantrySaveRequests(yaourt, { quantity: 500, lots: unchangedLots })).toEqual([]);
  });

  it("un seul lot : seuls les champs modifiés de la ligne", () => {
    const lait: EditableItem = { id: 8, quantity: 1000, expires_at: "2026-12-10", date_type: "dlc", lots: [{ id: 80, quantity: 1000, expires_at: "2026-12-10", date_type: "dlc" }] };
    expect(pantrySaveRequests(lait, { quantity: 900, expires_at: "2026-12-10", date_type: "dlc" })).toEqual([{ id: 8, quantity: 900 }]);
    expect(pantrySaveRequests(lait, { quantity: 1000, expires_at: "2026-12-10", date_type: "ddm" })).toEqual([{ id: 8, date_type: "ddm" }]);
  });
});
