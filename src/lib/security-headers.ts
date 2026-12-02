/**
 * En-têtes de sécurité HTTP, appliqués à toutes les réponses par next.config.ts.
 *
 * CSP sans nonce : un nonce imposerait le rendu dynamique de chaque page (guide « Content Security
 * Policy » de Next.js). `script-src` garde donc 'unsafe-inline', nécessaire aux scripts d'amorçage
 * de Next.js et au script du thème (layout) ; les autres directives restent strictes.
 */

/** Hôtes des photos de produits Open Food Facts (scanner, garde-manger). */
export const IMAGE_HOSTS = ["https://images.openfoodfacts.org", "https://static.openfoodfacts.org"];

export interface SecurityHeader {
  key: string;
  value: string;
}

export interface HeaderOptions {
  isDev: boolean;
  /** Site servi en HTTPS (APP_URL en https://) : HSTS et upgrade-insecure-requests */
  https: boolean;
}

/** Options déduites de l'environnement (NODE_ENV, APP_URL). */
export function headerOptionsFromEnv(env: Record<string, string | undefined> = process.env): HeaderOptions {
  return { isDev: env.NODE_ENV === "development", https: (env.APP_URL ?? "").trim().startsWith("https://") };
}

export function contentSecurityPolicy({ isDev, https }: HeaderOptions): string {
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    // 'unsafe-eval' : uniquement en développement (débogage de React)
    "script-src": ["'self'", "'unsafe-inline'", ...(isDev ? ["'unsafe-eval'"] : [])],
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": ["'self'", "data:", "blob:", ...IMAGE_HOSTS],
    "font-src": ["'self'"],
    // L'API est servie par le même domaine ; en développement, le rechargement à chaud passe par un WebSocket
    "connect-src": ["'self'", ...(isDev ? ["ws:", "wss:"] : [])],
    // Flux de la caméra du scanner de codes-barres
    "media-src": ["'self'", "blob:"],
    "worker-src": ["'self'", "blob:"],
    "manifest-src": ["'self'"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
    "frame-ancestors": ["'none'"],
  };
  const policy = Object.entries(directives).map(([name, values]) => `${name} ${values.join(" ")}`);
  // Seulement si le site est en HTTPS : servi en HTTP (développement, test sur le réseau local),
  // forcer HTTPS casserait le chargement des ressources
  if (https) policy.push("upgrade-insecure-requests");
  return policy.join("; ");
}

export function securityHeaders(options: HeaderOptions): SecurityHeader[] {
  return [
    { key: "Content-Security-Policy", value: contentSecurityPolicy(options) },
    // HTTPS obligatoire pendant 2 ans. Sans includeSubDomains : d'autres sous-domaines du même
    // domaine ne sont pas forcément en HTTPS.
    ...(options.https ? [{ key: "Strict-Transport-Security", value: "max-age=63072000" }] : []),
    { key: "X-Content-Type-Options", value: "nosniff" },
    // Doublon de frame-ancestors pour les anciens navigateurs
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    // Caméra pour le scanner (ce site seulement) ; le reste est coupé
    { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()" },
    { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  ];
}

/** Réponses de l'API : données personnelles, jamais mises en cache (navigateur, proxy, CDN). */
export const API_HEADERS: SecurityHeader[] = [{ key: "Cache-Control", value: "no-store" }];
