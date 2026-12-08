# Homologação — Editor de vídeo (CriaFlow Studio), Fase 1

Data: 04/12/2026 · Branch: `claude/criaflow-studio-ai` (PR #29, draft) · Entrega separada de áudio: `claude/criaflow-studio-audio` (PR #30, draft)

Tudo foi executado em **ambiente local** (Supabase local, dados fictícios, Chromium headless num contêiner Linux de
4 vCPU sem aceleração de vídeo por hardware). **Nada foi aplicado, publicado ou alterado em produção.** Produção foi
consultada apenas em leitura.

## Veredito

**Funcionalidade: aprovada com ressalvas. Liberação em produção: BLOQUEADA** até cumprir as 4 condições da seção
"Recomendação". Os bloqueios não são defeitos do editor; são pré-requisitos de operação (backup e migrations).

---

## 1. Funcionalidades aprovadas

| Área | Resultado | Evidência |
|---|---|---|
| Montagem: adicionar, cortar, dividir, reordenar, excluir, desfazer/refazer, autosave | Aprovada | `e2e-render/studio.spec.ts`, roteiro H5 |
| Exportação 30 s, 1 min e 3 min (cortes, sincronia, enquadramento, qualidade) | Aprovada (3 min só em 720p ou qualidade média — ver §2) | `evidencias/h3-metricas.json` |
| Fluxo real arquivo → worker → editor → exportação → worker → Composer, sem mexer em status | Aprovada | `evidencias/h4-h5-h6-resultado.json` |
| Cancelamento, falha de rede com nova tentativa, aba fechada no meio | Aprovada (após correções) | idem |
| Isolamento por workspace e papel de leitor (página, REST, RPC, Storage) | Aprovada | idem |
| Migration 27 (subida, rollback, reaplicação; sobre a cadeia equivalente à de produção) | Aprovada | §4 H2 |
| Desktop e celular, tema claro e escuro (360/390/768/1024/1440) | Aprovada (após correção da régua) | `evidencias/capturas/h7-*` |
| Backup + restauração isolada (procedimento) | Comprovada **localmente** | `evidencias/h1-restauracao-verificacao.txt` |

## 2. Problemas encontrados

| # | Problema | Gravidade | Situação |
|---|---|---|---|
| P1 | **Produção não tem backup automático** (plano Free) e nunca houve restauração testada | Alta (operacional) | **Aberto** — exige ação sua (§5) |
| P2 | Produção tem 13 migrations; o código depende das 19–27 (o `main` tem 19; os PRs #25–#29 completam) | Alta (deploy) | **Aberto** — exige autorização |
| P3 | Aba fechada durante a exportação deixava o projeto **"processando" para sempre** | Média | Corrigido |
| P4 | Chamada RPC que **nunca executava** (`void supabase.rpc(...)` — o builder só dispara com `then`) | Média | Corrigido; nenhuma outra ocorrência no código |
| P5 | Vídeo de 3 min em 1080p passa do **limite de 50 MB** (85,9 MB alta; 54,7 MB média): a exportação seria perdida no envio | Média | Corrigido: estimativa + bloqueio **antes** de renderizar, com alternativas |
| P6 | Vídeos enviados pelo editor **sem miniatura em produção** (o worker de produção é Edge Function, sem ffmpeg) | Baixa | Corrigido no Studio (miniatura gerada no navegador) |
| P7 | Régua da linha do tempo ilegível no celular (rótulos sobrepostos em 360–390 px) | Baixa | Corrigido |
| P8 | Envio usa o rótulo de tipo do navegador em vez do tipo validado (`.m4a` → `audio/x-m4a` → Storage recusa 415) | Média na entrega de áudio; latente no vídeo | Corrigido nas duas branches |
| P9 | Tela Dividida tem os mesmos problemas P3 e P6 | Baixa | **Aberto** — fora do escopo (módulo externo) |
| P10 | Títulos longos cortados demais na lista do Hub no celular ("Víd…") — padrão visual vindo do PR #28 | Cosmético | Aberto |

## 3. Correções realizadas (todas em `claude/criaflow-studio-ai`, sem migration nova)

- **Exportação interrompida**: depois de 1 h em "processando", o projeto passa a erro recuperável ao abrir o editor;
  o Hub mostra "Exportação interrompida"; o navegador pede confirmação ao fechar a aba durante a exportação.
  (`packages/domain/src/studio/timeline.ts` → `isStaleStudioRender`; `editor.tsx`; `create/page.tsx`)
- **RPC preguiçosa**: `.then(...)` explícito.
- **Guarda de tamanho**: `estimateStudioExportBytes` / `maxStudioSecondsFor` calibrados pelas medições reais (+8 % de
  margem); aviso "Tamanho estimado" e bloqueio com sugestão (resolução/qualidade ou duração máxima).
- **Miniatura no navegador** ao enviar origem.
- **Régua** com densidade pelo espaço (≥ 44 px entre rótulos).
- **Tipo do arquivo** no envio reembalado com o tipo validado (`lib/split/library.ts`).

Testes de domínio: 144/144 (inclui os novos de estimativa e de exportação interrompida).

## 4. Testes executados e evidências

### H1 — Backup e restauração isolada
- `scripts/backup/backup-restore-verify.sh`: dump (papéis, esquema, dados) + **políticas do Storage** (o `db dump` não
  as inclui — defeito encontrado e contornado), restauração numa pilha descartável e comparação.
- Resultado local: **48/48 tabelas com contagem idêntica**, impressão digital de estrutura igual (65 políticas, RLS,
  funções, gatilhos) → restauração **comprovada no ambiente local**.
- **Não executado contra produção** (exige a URL do banco com senha, que não deve passar por mim). Os **arquivos do
  Storage** (vídeos) não entram no dump: precisam de cópia separada.

### H2 — Migration 27 em banco de teste
- Do zero, sobre dados locais e sobre a **cadeia equivalente à de produção** (as 13 primeiras): sobe, desce e sobe — OK.
- Rollback (`docs/rollback/20261204000027_down.sql`): impressão digital das outras 44 tabelas inalterada.
- Reaplicar sem rollback falha de forma atômica ("relation already exists") — não deixa estado parcial.
- Permissões: `search_path` fixo, RLS ativa, `anon` sem acesso ao esquema `app`. Avisos do lint: só o padrão de cast
  implícito de enum já existente no projeto.

### H3 — Exportações (Chromium headless, 4 vCPU, sem aceleração de hardware)
Origens sintéticas de 100 s com flash branco + bipe de 1 kHz a cada 10 s (permite medir cortes e sincronia).

| Caso | Tempo | Tamanho | Sincronia A/V | SSIM vs referência ffmpeg | Memória |
|---|---|---|---|---|---|
| 30 s · 1080 · alta | 39,5 s | 14,3 MB | 11 ms | 0,99 | heap JS 229 MB · Chromium 1,4 GB |
| 1 min · 1080 · alta | 85,6 s | 28,5 MB | 16 ms | 0,99 | — |
| 1 min · 720 · alta | 39,5 s | 13,9 MB | ok | ok | — |
| 3 min · 720 · média | 129 s | 27 MB | ok | ok | — |
| 3 min · 1080 · média | 269 s | **54,7 MB (> 50 MB)** | ok | ok | — |
| 3 min · 1080 · alta | 256,8 s | **85,9 MB (> 50 MB)** | ok | ok | heap JS 332 MB |

Cortes exatos em todos os casos. **Interpretação:** em computadores com codificador de hardware o tempo tende a cair
(inferência, não medida); celulares fracos podem ser mais lentos. Os dois casos > 50 MB agora são bloqueados antes de
renderizar. Teste repetível: `STUDIO_LONG=1 pnpm exec playwright test -c playwright.editorial.config.ts e2e-render/studio-long.spec.ts`.

### H4/H5/H6 — No app, com o worker real em modo Edge (`scripts/ux/studio-homolog.cjs`): **37/37**
- **H5:** origens analisadas pelo worker (pronto, metadados, miniatura) → exportação em ~22 s → worker analisa o MP4
  (h264/aac, 1080×1920) → "Agendar publicação" em ~26 s → Composer abre com o vídeo. Nenhum status alterado à mão.
- **H4:** cancelar volta a rascunho sem criar mídia; falha de rede registra o erro, não deixa mídia presa, mantém o
  arquivo para baixar e a nova tentativa conclui; aba fechada → aviso e recuperação (única intervenção declarada: o
  início da exportação foi recuado 2 h no banco para simular o tempo).
- **H6:** outro workspace recebe 404 nas páginas, 0 linhas/negação no REST, 42501 nas 4 RPCs, sem URL do Storage;
  leitor vê mas não exporta, não altera, não duplica, não exclui.

### H7 — Visual
- Tour automático (Studio com conteúdo, Studio com erro, Hub) em 360/390/768/1024/1440 × claro/escuro: **50/50** sem
  rolagem horizontal, sem erro de JavaScript e **sem violações axe (WCAG 2.2 AA)**. Revisão manual das capturas
  encontrou P7 (corrigido) e P10.

### Regressão
- Render no navegador (Card Editorial, Tela Dividida, Studio): **45/45** (+6 longos, executados no H3).
- Build de produção: OK. E2E do app (desktop + celular): **82/82** (4 ignorados por desenho, dependem de backend real).
- Tela Dividida + Studio após a correção de tipo do arquivo: 12/12.

### Entrega separada — MP3/M4A (PR #30, migration 28, **não aplicada em produção**)
Banco 213/213 · worker 142 (+5 ignorados) · render 48/48 · build OK · **no app com worker real: 16/16** · migration
28 com dados: `kind` das 48 mídias inalterado · rollback recusa com áudio presente e, sem áudio, volta ao estado da 27
com dados idênticos. Detalhes em `docs/studio/AUDIO_MP3_M4A.md`.

## 5. Riscos restantes

1. **Sem backup de produção** (P1). Qualquer migration sem backup é irreversível na prática.
2. **Pilha de PRs** (#25 → #26 → #27 → #28 → #29 [→ #30]): o #29 depende do #28 e todos precisam entrar **em ordem**;
   produção precisa das migrations 19–27. Ambos (#28 e #29) estão mergeáveis e com CI `verify` verde, mas o #28 sozinho
   tem 51 arquivos de UX — revisão humana recomendada antes.
3. **Desempenho em dispositivos reais** não medido (só contêiner). Exportar 3 min pode levar vários minutos com a aba aberta.
4. **Só Chromium testado.** WebCodecs no Safari/Firefox tem suporte diferente; o editor detecta e avisa, mas não foi executado.
5. **Tela Dividida** mantém P3/P6 (fora do escopo).
6. Direitos de uso dos vídeos/músicas: declaração do usuário na exportação; **não é análise jurídica**.

## 6. Recomendação

**Bloquear a liberação em produção agora; aprovar a Fase 1 funcionalmente.** Liberar quando, nesta ordem:

1. **Backup de produção** feito por você com `scripts/backup/backup-restore-verify.sh` (URL do banco só em variável de
   ambiente na sua máquina) + cópia dos arquivos do Storage + restauração isolada comprovada.
2. **Revisão e merge da pilha em ordem** (#25 … #29), com sua autorização a cada merge.
3. **Migrations 19–27 em produção** com sua autorização explícita, logo após o backup.
4. **Teste curto em produção** com conta própria: enviar 2 vídeos, exportar 30 s, abrir no Composer, **sem publicar**.

A entrega de áudio (PR #30) deve vir **depois** da Fase 1 estável em produção, como passo separado.
O que me faria mudar a recomendação: um backup de produção comprovado e as migrations aplicadas sem erro tornam a
liberação recomendável; falha na restauração ou divergência de esquema em produção manteriam o bloqueio.
