# Zellon AI 5.0 — relatório de release (homologação)

Data: 16/12/2026 · Branch `claude/zellon-redesign` (PR #35, rascunho) · Homologação: https://criaflow-demo.vercel.app (Supabase `oejdfucnvrsusdbjkfmm`)

Escopo de autorização respeitado: nenhuma alteração em produção, nenhum merge, nenhuma migration remota nova, Groq real **desligada** (0 chamadas pagas), nenhuma cobrança, nenhuma publicação em rede social. Dados usados: contas descartáveis `beta1…beta5-15122226@exemplo.test`.

## 1. Decisão

| Item | Decisão |
|---|---|
| Studio (editor + exportação + formatos) | **GO para homologação/beta fechado** |
| Legendas | **GO condicional** — funcionam com SRT importado e burn-in; não são salvas em homologação até aplicar a migration 45; transcrição automática depende de autorização da Groq |
| Auto Clips | **GO condicional** — gera MP4 reais a partir de transcrição (SRT ou salva); seleção de trechos é heurística determinística; análise por IA **não ligada** |
| Produção | **NO-GO** — não avaliado nem autorizado neste sprint |

## 2. Funcionalidades

### Concluídas (código + testes reais)
- **Formatos M4**: 9:16, 1:1, 4:5, 16:9 mudam o tamanho real do canvas e do MP4 (não só CSS). Resoluções oferecidas conforme `canEncodeVideo` do aparelho; opções não codificáveis ficam desabilitadas.
- **Editor (M0–M3, já entregues)**: cortar/dividir (S), aparar, excluir, reordenar por arrastar, desfazer/refazer (Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y), zoom da timeline, volume >100 %, fades por clipe, master, normalização LUFS, filtros e cor, textos com fontes OFL, animações e camadas, autosave, foco (F), exportação MP4 H.264/AAC com progresso, erro e cancelamento, download e salvar na Biblioteca.
- **Legendas M5**: modelo por mídia em tempo de origem, mapeado pelos cortes (`captionsOnTimeline`); edição de texto e tempo, dividir/juntar/remover, 1 estilo por projeto com presets, destaque por palavra; mesma função de desenho na prévia e no MP4 (burn-in); importar/baixar SRT; extração de áudio M4A 16 kHz no navegador para vídeos MOV/grandes antes de transcrever.
- **Auto Clips**: escolher vídeo da Biblioteca → transcrição (salva, SRT ou Groq quando liberada) → durações 15/30/45/60 s → candidatos com início/fim/título/motivo/pontuação (com aviso de que não é previsão de viralização) → aprovar/descartar/ajustar início e fim (encaixe em limites de palavra) → enquadramento 9:16 manual → gerar lote (até 10, sequencial, cancelável) com legendas opcionais → MP4 na Biblioteca + projeto Studio editável + link "Enviar ao Composer" (não publica nada).
- Papéis: leitor vê a tela com ações desabilitadas; outro workspace recebe 404.

### Parciais / não feitas
- **Timeline multitrack livre**: há uma trilha de vídeo sequencial + música + camadas de texto + legendas. Não há várias trilhas de vídeo sobrepostas (PiP).
- **Análise de cortes por IA (LLM)**: domínio pronto e testado (`buildClipsPrompt`, `parseClipsResponse` com validação/encaixe, `mergeWithFallback`), mas **não ligado à rota** — exige autorização de consumo.
- **Transcrição automática**: rota existe e retorna 503 "não está disponível neste ambiente" (`TRANSCRIBE_ENABLED` ausente). Validada só com mocks.
- **Legendas salvas em homologação**: dependem da migration 45 (não aplicada). Sem ela, o painel avisa "Este ambiente ainda não guarda legendas"; o burn-in no lote do Auto Clips funciona porque usa a transcrição em memória.
- Legendas não entram no histórico de desfazer/refazer.
- Sem rastreamento de rosto/enquadramento automático (só manual).

## 3. Testes e evidências (todos executados)

| Suíte | Resultado |
|---|---|
| Domínio (vitest) | 20 arquivos, 318 testes PASS (inclui formats 4, captions 45, clips 38, clip-project 4) |
| Banco/RLS (`scripts/test-db.sh`, Postgres local com todas as migrations até 45) | DB 312/312, rotas 16/16, worker 163 + 5 ignorados |
| Web tsc / eslint | 0 erros / 0 avisos |
| E2E app (Playwright) | 96 PASS, 4 ignorados |
| Render real (Playwright + ffprobe/ffmpeg) | 66/66 PASS — inclui formatos (5), legendas prévia×MP4 (3), extração de áudio MOV (2), Auto Clips (2) |
| Regressão M0–M3 | incluída nas 66 do render |

### Homologação (deploy `dpl_2USc1JfZ8xNfVFguN9YewdYDbwRm`)
| Cenário (conta) | Resultado |
|---|---|
| Upload real long-talk.mp4 70 s pela Biblioteca (beta1) | PASS — `ready`, 1280×720, 70 000 ms |
| Transcrever com Groq desligada | PASS — 503, mensagem "A transcrição ainda não está disponível neste ambiente.", sem custo |
| Importar SRT (14 trechos) → 4 candidatos de 15 s | PASS |
| Aprovar 2 e gerar | PASS — 2 MP4 em 42 s; ffprobe: H.264 1080×1920 + AAC, 14,6 s; `source_studio_id` preenchido |
| Projeto do corte no Studio: 9:16 → 1:1 | PASS — razão do canvas 0,5627 → 1,0 |
| Aba Legendas sem migration 45 | PASS — aviso de não-salvamento |
| Celular 390 px | PASS — sem rolagem horizontal |
| Erros de JavaScript | 0 |
| Leitor (beta3) | PASS — Transcrever e Encontrar cortes desabilitados |
| Isolamento (beta4 → rotas/IDs da beta1) | PASS — 404 em Auto Clips, Studio, Composer e com IDs no próprio workspace |
| Exclusão da conta descartável beta5 | PASS — 4,1 s, `/login?notice=account-deleted`; token antigo 403, refresh 400, novo login 400; usuário e workspace removidos |

Scripts: `z50/autoclips-homolog.cjs`, `z50/iso.cjs`, `z50/beta35.cjs` (scratchpad da sessão; senha lida de arquivo, nunca impressa).

## 4. Bugs e riscos

| # | Item | Gravidade | Situação |
|---|---|---|---|
| R1 | Envio interrompido (aba fechada/navegação) deixa `media_assets` em `uploading` sem limpeza visível | Média | Encontrado no teste (1 registro na beta1). Não achei limpeza automática de mídia `uploading` no banco/worker; criar job que expira `uploading` > 24 h (pré-existente, não introduzido no 5.0) |
| R2 | Exportação depende de WebCodecs do navegador; aparelhos sem H.264 encoder recebem erro `no_encoder_size` | Média | Tratado com mensagem e resoluções desabilitadas; Firefox/Safari antigos não exportam |
| R3 | Lote do Auto Clips roda no navegador; vídeos longos (> 30 min) pesam memória | Média | Limite de extração 1 800 s; lote ≤ 10, sequencial, cancelável |
| R4 | Candidatos heurísticos podem escolher trechos sem gancho | Baixa | Usuário aprova/ajusta; nada é gerado sem aprovação |
| R5 | Legendas ficam só em memória em homologação até a migration 45 | Média | Aviso explícito na UI |
| R6 | Pontuação mal interpretada como previsão | Baixa | Disclaimer `CLIP_SCORE_DISCLAIMER` na tela |

Nenhum bug de segurança encontrado no sprint.

## 5. Migrations pendentes

| Migration | Ambiente | Situação |
|---|---|---|
| `20261222000045_studio_captions.sql` | homologação | **Pronta, não aplicada** — coluna `captions jsonb` (≤ 512 KB), gatilho de validação (≤ 60 trilhas, mídias do mesmo workspace), `grant update(captions)`, cópia na duplicação. Rollback: `docs/rollback/20261222000045_down.sql` |
| 40–45 | produção | Fora do escopo; não avaliado |

## 6. Custos e limites
- Groq Whisper `whisper-large-v3-turbo`: US$ 0,04/hora de áudio, cobrança mínima de 10 s por requisição. Cota da migration 43: 600 s totais por workspace no período configurado; orçamento IA 500 000 micros/dia.
- Arquivo de áudio para transcrição ≤ 24 MB (M4A mono 16 kHz ≈ 3 h).
- Exportação: custo zero de servidor (navegador). Armazenamento: MP4 de 15 s ≈ 2–4 MB.
- Custo gerado neste sprint: **zero** (sem Groq, sem Stripe real).

## 7. O que está realmente utilizável hoje (homologação)
1. Editor do Studio completo com os 4 formatos e exportação MP4 real.
2. Auto Clips com SRT importado ou transcrição já salva → MP4 verticais na Biblioteca → Composer manual.
3. Legendas por SRT com burn-in no MP4 (sem salvar no projeto até a migration 45).

## 8. Próximos passos (exigem sua aprovação)
1. **Aplicar a migration 45 em homologação** (reversível pelo script de rollback).
2. **Ligar a transcrição Groq real em homologação** (`TRANSCRIBE_ENABLED` + chave só em homologação), com teto de 600 s.
3. **Ligar a análise de cortes por IA** (rota nova usando `buildClipsPrompt`/`parseClipsResponse`, fallback heurístico já pronto).
4. Depois: limpeza de envios órfãos (R1), legendas no desfazer/refazer, multitrack de vídeo (PiP).
