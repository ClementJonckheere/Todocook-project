import type { Worker } from "tesseract.js";
import { isPdf, maxPages, receiptLines } from "./receipt";

const assets = "/receipt-assets";
const maxPixels = 4200000;
class TooManyPages extends Error {}

function surface(width: number, height: number, scale: number) {
  const ratio = Math.min(scale, Math.sqrt(maxPixels / (width * height)), 8192 / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(width * ratio);
  canvas.height = Math.ceil(height * ratio);
  return { canvas, ratio };
}

async function photo(file: File) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const { canvas } = surface(image.naturalWidth, image.naturalHeight, 1.5);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error();
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function readReceipt(files: File[], signal: AbortSignal, progress: (label: string) => void, forceOcr = false) {
  let worker: Worker | undefined;
  let task: import("pdfjs-dist").PDFDocumentLoadingTask | undefined;
  const pages: string[] = [];
  let label = "";
  let usedOcr = false;
  function check() {
    if (signal.aborted) throw new Error("Annulé");
  }
  function release() {
    void worker?.terminate().catch(() => undefined);
    void task?.destroy().catch(() => undefined);
    task = undefined;
    worker = undefined;
  }
  async function recognize(canvas: HTMLCanvasElement) {
    try {
      check();
      if (!worker) {
        progress("Chargement de la lecture en français…");
        const { createWorker, OEM } = await import("tesseract.js");
        check();
        worker = await createWorker("fra", OEM.LSTM_ONLY, {
          workerPath: assets + "/ocr.js", workerBlobURL: false,
          corePath: assets, langPath: assets,
          errorHandler: () => { /* la promesse de lecture signale l’erreur */ },
          logger: ({ status, progress: fraction }) => {
            if (!signal.aborted && status === "recognizing text")
              progress(label + " · " + Math.round(100 * fraction) + " %");
          },
        });
        check();
      }
      usedOcr = true;
      progress(label);
      return (await worker.recognize(canvas)).data.text.trim();
    } finally {
      canvas.width = canvas.height = 0;
    }
  }
  signal.addEventListener("abort", release, { once: true });
  try {
    if (isPdf(files[0])) {
      progress("Ouverture du PDF…");
      const pdf = await import("pdfjs-dist/legacy/build/pdf.mjs");
      pdf.GlobalWorkerOptions.workerSrc = assets + "/pdf.worker.mjs";
      const data = await files[0].arrayBuffer();
      check();
      task = pdf.getDocument({ data, isEvalSupported: false, useWasm: false, maxImageSize: 24000000 });
      const doc = await task.promise;
      if (doc.numPages > maxPages) throw new TooManyPages();
      for (let i = 1; i <= doc.numPages; i++) {
        check();
        label = "Page " + i + " sur " + doc.numPages;
        progress(label);
        const page = await doc.getPage(i);
        const content = forceOcr ? null : await page.getTextContent();
        let text = receiptLines((content?.items ?? []).flatMap(item => "str" in item
          ? [{ text: item.str, x: item.transform[4], y: item.transform[5], height: item.height }] : []));
        // Une page scannée peut avoir un simple numéro de page en texte natif.
        if (text.replace(/\s/g, "").length < 12) {
          const view = page.getViewport({ scale: 1 });
          const { canvas, ratio } = surface(view.width, view.height, 3);
          await page.render({ canvas, viewport: page.getViewport({ scale: ratio }) }).promise;
          text = await recognize(canvas) || text;
        }
        pages.push(text);
        page.cleanup();
      }
    } else {
      for (const [i, file] of files.entries()) {
        check();
        label = "Image " + (i + 1) + " sur " + files.length;
        progress(label);
        pages.push(await recognize(await photo(file)));
      }
    }
    check();
    if (!pages.some(Boolean)) throw new Error();
    return { pages, usedOcr };
  } catch (error) {
    if (error instanceof TooManyPages) throw new Error("Ce PDF dépasse les capacités de lecture. Limitez-le à 8 pages.");
    if (error instanceof Error && error.name === "PasswordException")
      throw new Error("Ce PDF est protégé. Importez une copie déverrouillée ou des captures d’écran.");
    throw new Error((label ? label + " · " : "") + "Lecture impossible. Vérifiez la connexion et essayez un PDF lisible ou une photo nette en JPEG ou PNG.");
  } finally {
    signal.removeEventListener("abort", release);
    release();
  }
}
