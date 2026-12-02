import { contentSecurityPolicy, headerOptionsFromEnv, securityHeaders } from "@/lib/security-headers";
import nextConfig from "../../next.config";

const directive = (policy: string, name: string) =>
  policy.split("; ").find((part) => part.startsWith(`${name} `))?.slice(name.length + 1).split(" ");
const production = { isDev: false, https: true };

describe("en-têtes de sécurité", () => {
  it("CSP de production : pas d'eval, aucune page encadrable, images Open Food Facts autorisées", () => {
    const policy = contentSecurityPolicy(production);
    expect(directive(policy, "script-src")).toEqual(["'self'", "'unsafe-inline'"]);
    expect(directive(policy, "frame-ancestors")).toEqual(["'none'"]);
    expect(directive(policy, "object-src")).toEqual(["'none'"]);
    expect(directive(policy, "connect-src")).toEqual(["'self'"]);
    expect(directive(policy, "img-src")).toContain("https://images.openfoodfacts.org");
    expect(policy).toContain("upgrade-insecure-requests");
  });

  it("CSP de développement : eval et WebSocket du rechargement à chaud", () => {
    const policy = contentSecurityPolicy({ isDev: true, https: false });
    expect(directive(policy, "script-src")).toContain("'unsafe-eval'");
    expect(directive(policy, "connect-src")).toEqual(["'self'", "ws:", "wss:"]);
  });

  it("HTTPS forcé (HSTS, upgrade-insecure-requests) seulement si APP_URL est en https://", () => {
    expect(headerOptionsFromEnv({ NODE_ENV: "production", APP_URL: "https://todocook.fr" })).toEqual(production);
    const http = headerOptionsFromEnv({ NODE_ENV: "production", APP_URL: "http://192.168.1.20:3000" });
    expect(http).toEqual({ isDev: false, https: false });
    expect(contentSecurityPolicy(http)).not.toContain("upgrade-insecure-requests");
    expect(securityHeaders(http).map((h) => h.key)).not.toContain("Strict-Transport-Security");
    expect(securityHeaders(production).find((h) => h.key === "Strict-Transport-Security")!.value).toBe("max-age=63072000");
  });

  it("les autres en-têtes sont toujours présents ; la caméra reste permise au site", () => {
    for (const options of [production, { isDev: true, https: false }]) {
      const keys = securityHeaders(options).map((header) => header.key);
      for (const key of ["Content-Security-Policy", "X-Content-Type-Options", "X-Frame-Options", "Referrer-Policy", "Permissions-Policy", "Cross-Origin-Opener-Policy"]) {
        expect(keys).toContain(key);
      }
    }
    expect(securityHeaders(production).find((h) => h.key === "Permissions-Policy")!.value).toContain("camera=(self)");
  });

  it("next.config applique les en-têtes partout et interdit le cache des réponses de l'API", async () => {
    const rules = await nextConfig.headers!();
    expect(rules.find((rule) => rule.source === "/:path*")!.headers.map((h) => h.key)).toContain("Content-Security-Policy");
    expect(rules.find((rule) => rule.source === "/api/:path*")!.headers).toEqual([{ key: "Cache-Control", value: "no-store" }]);
    expect(nextConfig.poweredByHeader).toBe(false);
  });
});
