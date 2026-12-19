# Landing V5 — integração

- Arquivos: `apps/web/public/zellon-landing-pro/` (HTML/CSS/JS estático, VSL de 60 s, legendas pt-BR/en/es, capturas).
- Rota: `/` reescrita (sem redirecionamento) para a V5 **somente** com `ZELLON_LANDING_V5=1` no build (`apps/web/next.config.ts`).
  O cookie `zellon_locale` (o mesmo do app) escolhe pt-BR, en ou es; `assets/locale.js` grava o cookie ao trocar de idioma.
- Fallback: sem a flag, vale a home React anterior (`apps/web/app/page.tsx`, intacta). Rollback = remover a flag e refazer o build.
- `proxy.ts` não roda nos assets da landing (evita consulta de sessão por arquivo estático).
- Testes: `e2e/landing-v5.spec.ts` (roda com a flag; sem ela é pulado e `public.spec.ts`/`i18n.spec.ts` cobrem a home antiga).

## Antes de produção (decisão do proprietário)
- Remover `noindex,nofollow` das três páginas.
- Revisar textos de status ("Anunciado oficialmente", "Em validação", planos "a confirmar") — o pacote os trouxe assim e eles não foram alterados.
