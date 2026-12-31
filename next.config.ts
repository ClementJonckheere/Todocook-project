import type { NextConfig } from "next";
import { API_HEADERS, headerOptionsFromEnv, securityHeaders } from "./src/lib/security-headers";

const nextConfig: NextConfig = {
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "images.openfoodfacts.org",
      },
    ],
  },
  // Le driver Postgres reste un module Node chargé tel quel (non empaqueté)
  serverExternalPackages: ["pg"],
  // Pas d'en-tête « X-Powered-By: Next.js »
  poweredByHeader: false,
  async headers() {
    return [
      // HSTS et upgrade-insecure-requests seulement si APP_URL est en https://
      { source: "/:path*", headers: securityHeaders(headerOptionsFromEnv()) },
      { source: "/api/:path*", headers: API_HEADERS },
      // WebAssembly est réservé au worker OCR chargé directement depuis notre origine.
      { source: "/receipt-assets/ocr.js", headers: [{ key: "Content-Security-Policy", value: "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'" }] },
      { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache, must-revalidate" }] },
    ];
  },
};

export default nextConfig;
