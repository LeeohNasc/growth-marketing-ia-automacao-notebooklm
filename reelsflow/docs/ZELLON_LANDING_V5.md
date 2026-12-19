# Landing V5 — integração

- Arquivos: `apps/web/public/zellon-landing-pro/` (HTML/CSS/JS estático, VSL de 60 s, legendas pt-BR/en/es, capturas).
- Rota: `/` reescrita (sem redirecionamento) para a V5 **somente** com `ZELLON_LANDING_V5=1` no build (`apps/web/next.config.ts`).
  O cookie `zellon_locale` (o mesmo do app) escolhe pt-BR, en ou es; `assets/locale.js` grava o cookie ao trocar de idioma.
- Fallback: sem a flag, vale a home React anterior (`apps/web/app/page.tsx`, intacta). Rollback = remover a flag e refazer o build.
- `proxy.ts` não roda nos assets da landing (evita consulta de sessão por arquivo estático).
- Testes: `e2e/landing-v5.spec.ts` (roda com a flag; sem ela é pulado e `public.spec.ts`/`i18n.spec.ts` cobrem a home antiga).

## Conteúdo (19/12/2026)
- Demonstração com 10 telas capturadas do app. Editor, Legendas, Auto Clips, Tela Dividida, Card Editorial e Compositor foram
  capturados na homologação (workspace de demonstração) usando o próprio VSL do Zellon como mídia: legendas geradas pela transcrição
  (Groq/Whisper) e Auto Clips com 4 momentos sugeridos pela IA (transcrição de 13 trechos, duração 15 s). Nada foi exportado,
  publicado ou agendado. Central de comando, Calendário, Resultados e Biblioteca seguem do ambiente local fictício
  (`scripts/ux/ambiente-ux.sh`); a Biblioteca da homologação contém vídeos de terceiros e não foi usada.
- Recursos descritos só com o que foi implementado e validado (editor com 2ª faixa, textos, música, filtros e MP4; legendas por
  transcrição ou SRT/VTT; Auto Clips; Card Editorial; Tela Dividida). **Não anunciados:** velocidade, keyframes, transições e 3ª trilha
  (Studio Advanced RC3 validado só localmente com mídia sintética) e edição em lote (indisponível).
- Planos: `docs/PLANOS_E_QUOTAS.md` diz que os planos são provisórios e não aprovados e nenhum preço foi cadastrado. A landing mantém
  mensal/anual **sem preço** ("condições a confirmar").
- Proxy: `e2e/landing-v5.spec.ts` ("landing V5 × proxy") prova que rotas privadas seguem exigindo login, que caminhos que imitam o
  prefixo não escapam do proxy e que os arquivos da landing mantêm CSP/X-Frame-Options sem `set-cookie`.

## Antes de produção (decisão do proprietário)
- Remover `noindex,nofollow` das três páginas.
- Aprovar preços (se houver) antes de qualquer valor na seção de planos.
