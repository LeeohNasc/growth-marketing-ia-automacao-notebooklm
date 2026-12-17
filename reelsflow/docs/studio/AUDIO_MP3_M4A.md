# Áudio MP3/M4A como música do Editor de vídeo — entrega separada

**Estado:** pronto para revisão, **não aplicado em produção**. Depende da migration 27 (Fase 1) e adiciona a **migration 28**.
Nada aqui muda dados existentes; aplicar em produção exige autorização explícita, backup antes e a pilha de PRs integrada em ordem.

## O que faz
- A Biblioteca aceita **MP3 (`audio/mpeg`) e M4A (`audio/mp4`)**, até 50 MB, com `kind = 'audio'`.
- No Editor, aba **Áudio → Enviar MP3/M4A**; o áudio vira a música de fundo (volume, fades, trecho, início).
- **Clipes continuam só vídeo** (regra no banco e na interface). **Áudio nunca é publicável**: gatilho no banco
  recusa áudio em `campaign_media` e `publication_jobs`; seletores de campanha e Composer não o oferecem.
- O worker (modo Edge, sem ffmpeg) confere o conteúdo e lê a duração: MP3 (ID3, Xing/VBRI, CBR) e M4A (rejeita M4A com vídeo).

## Evidências (ambiente local, dados fictícios)
| Teste | Resultado |
|---|---|
| Banco (`supabase/tests`) — inclui `audio.test.ts` | 213/213 |
| Worker — leitor de MP3/M4A × ffprobe (6 formatos + 3 recusas) | 14/14 (suite: 142 + 5 ignorados) |
| Render no navegador (`e2e-render`, inclui música MP3/M4A e "áudio não serve como clipe") | 48/48 |
| Build de produção do app | OK |
| No app, com worker real em modo Edge (`scripts/ux/studio-audio-homolog.cjs`) | 16/16 — `evidencias/h8-resultado.json` |
| Migration 28 no banco local com dados: `kind` das 48 mídias existentes inalterado | OK |
| Rollback (`docs/rollback/20261204000028_down.sql`): recusa com áudio presente; sem áudio volta ao estado da 27 com dados idênticos; up/down/up/down | OK |

## Defeito encontrado e corrigido nesta homologação
O navegador rotula `.m4a` como `audio/x-m4a`; com Blob/File o supabase-js envia esse rótulo e ignora `contentType`,
e o bucket recusava o envio (415 `InvalidMimeType`). Testes de banco e de unidade não pegavam (não passam pelo navegador).
Correção em `lib/split/library.ts`: o arquivo é reembalado com o tipo já validado. Aplicada também na Fase 1.

## Riscos e limites
- **Direitos autorais:** o CriaFlow não oferece músicas; a responsabilidade é declarada pelo usuário na exportação. Não é análise jurídica.
- Testado só em Chromium. Safari/Firefox: os rótulos de tipo variam (motivo da correção acima), mas não foram executados.
- A migration recria a coluna gerada `kind` (reescreve `media_assets`): em tabela grande pode bloquear escrita por alguns
  segundos. Em produção hoje a tabela é pequena (inferência a confirmar no momento da aplicação).
- O rollback exige remover antes os áudios (e projetos que os usam) — com backup.
- Nomes iguais aparecem iguais no seletor de música (ex.: vários "music"); melhoria de UX não incluída.
