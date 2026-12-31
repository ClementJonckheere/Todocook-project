import { fileIssue, joinPages, receiptLines } from "@/lib/receipt";
import { isPublicPage } from "@/lib/public-pages";

const image = { name: "courses.png", type: "image/png", size: 4000 };
const pdf = { name: "ticket.PDF", type: "", size: 10000 };

describe("import de ticket", () => {
  it("réserve la page aux membres connectés", () => {
    expect(isPublicPage("/tickets")).toBe(false);
  });
  it("accepte les PDF sans type MIME et les captures multiples", () => {
    expect(fileIssue([pdf])).toBeNull();
    expect(fileIssue([image, image])).toBeNull();
    expect(fileIssue([pdf, image])).toBeTruthy();
    expect(fileIssue([pdf, pdf])).toBeTruthy();
  });
  it("refuse les formats non pris en charge, les fichiers vides et les dépassements", () => {
    expect(fileIssue([{ ...image, type: "image/svg+xml" }])).toBeTruthy();
    expect(fileIssue([{ ...image, size: 0 }])).toBeTruthy();
    expect(fileIssue([{ ...image, size: 16000000 }])).toBeTruthy();
    expect(fileIssue(Array(7).fill(image))).toBeTruthy();
    expect(fileIssue(Array(3).fill({ ...image, size: 12000000 }))).toBeTruthy();
  });
  it("rapproche les colonnes d’un PDF par position", () => {
    const part = (text: string, x: number, y: number) => ({ text, x, y, height: 10 });
    expect(receiptLines([part("Lait", 1, 120), part("Riz", 1, 100),
      part("2,00", 80, 99), part("1,20", 80, 120)])).toBe("Lait 1,20\nRiz 2,00");
  });
  it("préserve les doubles achats et ne supprime un chevauchement que sur demande", () => {
    const pages = ["Lait\nLait\nRiz  2,00", "LAIT\nRiz 2,00\nTOTAL"];
    expect(joinPages(pages, false)).toEqual({ text: pages.join("\n"), overlaps: 2 });
    expect(joinPages(pages, true).text).toBe("Lait\nLait\nRiz  2,00\nTOTAL");
    expect(joinPages(["Lait", "Lait"], true).text).toBe("Lait\nLait");
  });
});
