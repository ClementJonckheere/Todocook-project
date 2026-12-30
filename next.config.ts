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
      { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache, must-revalidate" }] },
    ];
  },
};

export default nextConfig;
