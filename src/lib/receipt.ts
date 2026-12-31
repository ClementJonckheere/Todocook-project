export const maxFiles = 6;
export const maxPages = 8;
const mb = 1024 * 1024;

export function fileIssue(files: Pick<File, "size" | "type" | "name">[]): string | null {
  if (!files.length || files.length > maxFiles) return "Choisissez un PDF ou jusqu’à 6 images.";
  if (files.some(f => !f.size)) return "Un fichier est vide.";
  if (files.some(f => f.size > 15 * mb) || files.reduce((total, f) => total + f.size, 0) > 30 * mb)
    return "Limite de 15 Mo par fichier et 30 Mo au total.";
  if (files.some(isPdf)) return files.length === 1 ? null : "Importez un seul PDF à la fois, sans images supplémentaires.";
  if (files.some(f => !/^image\/(jpeg|png|webp|heic|heif)$/i.test(f.type) &&
      (f.type || !/\.(jpe?g|png|webp|heic|heif)$/i.test(f.name))))
    return "Choisissez une photo, une capture d’écran ou un PDF.";
  return null;
}

export function isPdf(file: Pick<File, "type" | "name">) {
  return file.type === "application/pdf" || (!file.type && /\.pdf$/i.test(file.name));
}

// Certains PDF placent chaque prix à part, après tous les libellés.
export function receiptLines(parts: { x: number; y: number; text: string; height: number }[]) {
  const lines: string[] = [];
  let row: typeof parts = [];
  function flush() {
    if (row.length) lines.push(row.sort((a, b) => a.x - b.x).map(p => p.text.trim()).join(" "));
    row = [];
  }
  for (const part of parts.filter(p => p.text.trim()).sort((a, b) => b.y - a.y)) {
    if (row.length && Math.abs(row[0].y - part.y) > Math.max(1, part.height * 0.4)) flush();
    row.push(part);
  }
  flush();
  return lines.join("\n");
}

// Un même produit peut figurer plusieurs fois. Proposer seulement les recouvrements
// de plusieurs lignes consécutives, sans supprimer une ligne automatiquement.
export function joinPages(pages: string[], trimOverlap: boolean) {
  const lines: string[] = [];
  let overlaps = 0;
  let previous: string[] = [];
  const key = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
  for (const page of pages) {
    const next = page.trim().split(/\r?\n/).filter(line => line.trim());
    let skip = 0;
    for (let n = Math.min(previous.length, next.length, 100); n >= 2; n--) {
      if (previous.slice(-n).every((s, i) => key(s) === key(next[i]))) {
        skip = n;
        break;
      }
    }
    overlaps += skip;
    lines.push(...next.slice(trimOverlap ? skip : 0));
    previous = next;
  }
  return { text: lines.join("\n"), overlaps };
}
