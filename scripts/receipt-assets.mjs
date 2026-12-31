// Les moteurs sont servis par TodoCook. Aucun document ni texte ne quitte le navigateur.
import { copyFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const out = "public/receipt-assets";
mkdirSync(out, { recursive: true });
function copy(source, name) {
  copyFileSync(source, join(out, name));
}
copy(require.resolve("pdfjs-dist/legacy/build/pdf.worker.min.mjs"), "pdf.worker.mjs");
copy(require.resolve("tesseract.js/dist/worker.min.js"), "ocr.js");
copy(require.resolve("@tesseract.js-data/fra/4.0.0_best_int/fra.traineddata.gz"), "fra.traineddata.gz");
const core = dirname(createRequire(require.resolve("tesseract.js")).resolve("tesseract.js-core"));
for (const name of ["tesseract-core-simd-lstm.wasm.js", "tesseract-core-lstm.wasm.js"]) {
  copy(join(core, name), name);
}
