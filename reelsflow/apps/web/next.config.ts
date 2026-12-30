import type { NextConfig } from "next";

/**
 * Content-Security-Policy (revisão do PR #35, R3). O cookie de sessão precisa ser legível pelo cliente do navegador
 * (@supabase/ssr), então a CSP limita o estrago de um eventual XSS: scripts só do próprio site (o Next usa scripts
 * inline sem nonce, daí 'unsafe-inline'), wasm liberado só para hash/encoder ('wasm-unsafe-eval') e, principalmente,
 * conexões (fetch/WebSocket) SÓ para o próprio site e o Supabase DESTE ambiente — um token roubado não sai por fetch.
 */
function contentSecurityPolicy(): string {
  const dev = process.env.NODE_ENV !== "production";
  const supabase: string[] = [];
  try {
    const u = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "");
    supabase.push(u.origin, `${u.protocol === "https:" ? "wss" : "ws"}://${u.host}`);
    const ref = u.hostname.match(/^([a-z0-9]+)\.supabase\.co$/)?.[1];
    if (ref) supabase.push(`https://${ref}.storage.supabase.co`);
  } catch {
    // sem URL do Supabase: só o próprio site
  }
  return [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    `media-src 'self' blob: data: ${supabase.join(" ")}`.trim(),
    "font-src 'self' data:",
    `connect-src 'self' blob: data: ${supabase.join(" ")}${dev ? " ws: http://127.0.0.1:* http://localhost:*" : ""}`.trim(),
    "worker-src 'self' blob:",
    // prévia oficial do YouTube (modo de privacidade reforçada), carregada só quando a pessoa clica
    "frame-src https://www.youtube-nocookie.com",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'self'",
  ].join("; ");
}

const securityHeaders = [
  { key: "Content-Security-Policy", value: contentSecurityPolicy() },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
];

const nextConfig: NextConfig = {
  transpilePackages: ["@reelsflow/domain", "@reelsflow/s3"],
  poweredByHeader: false,
  // O indicador do modo de desenvolvimento cobre o rodapé da barra lateral nas capturas de revisão.
  devIndicators: false,
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // efeitos sonoros estáticos (Creative Library V2): cache de 1 dia no navegador (menos tráfego repetido)
      { source: "/sfx/:file*", headers: [{ key: "Cache-Control", value: "public, max-age=86400" }] },
    ];
  },
  /**
   * Landing V5 (HTML/CSS/JS estático em public/zellon-landing-pro) na rota "/", sem redirecionamento.
   * Ligada só com ZELLON_LANDING_V5=1 no build; sem a flag, vale a home React anterior (app/page.tsx),
   * que continua no código como fallback reversível. O idioma segue o mesmo cookie do app (zellon_locale).
   */
  async rewrites() {
    if (process.env.ZELLON_LANDING_V5 !== "1") return [];
    const home = (locale: string, page: string) => ({
      source: "/",
      has: [{ type: "cookie" as const, key: "zellon_locale", value: locale }],
      destination: `/zellon-landing-pro/${page}`,
    });
    return {
      beforeFiles: [home("en", "en/index.html"), home("es", "es/index.html"), { source: "/", destination: "/zellon-landing-pro/index.html" }],
      afterFiles: [],
      fallback: [],
    };
  },
};

export default nextConfig;
