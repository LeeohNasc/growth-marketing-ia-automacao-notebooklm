# Zellon AI 5.0 — relatório de release (homologação)

Data: 16/12/2026 · Branch `claude/zellon-redesign` (PR #35, rascunho) · Homologação: https://criaflow-demo.vercel.app (Supabase `oejdfucnvrsusdbjkfmm`)

Atualização 16/12 (autorização condicional): migration 45 aplicada **só na homologação**; Groq Whisper e análise de cortes por IA **ligadas só na homologação**. Produção intocada, sem merge, sem cobrança, sem publicação em rede social. Dados usados: contas descartáveis `beta1…beta5-15122226@exemplo.test`.

## 1. Decisão

| Item | Decisão |
|---|---|
| Studio (editor + exportação + formatos) | **GO para homologação/beta fechado** |
| Legendas (transcrição real, edição, salvamento, burn-in) | **GO para homologação/beta fechado** |
| Auto Clips com IA real | **GO para homologação/beta fechado** (com fallback heurístico) |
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
- **Análise por IA cobre os primeiros ~10 mil caracteres da transcrição** (≈ 10–15 min de fala); o restante do vídeo fica para a seleção heurística (a tela avisa "IA analisou até m:ss").
- Transcrição: arquivo ≤ 24 MB por pedido (vídeos maiores passam pela extração de áudio no navegador).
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

### Homologação com Groq real (deploy `dpl_5TGsmA6LFASrwULNTMDM3RmJ56MP`, conta beta1, vídeo de 70 s com fala real pt-BR)
| Cenário | Resultado |
|---|---|
| Migration 45: apply → rollback → reapply no Postgres local | PASS — rollback devolve `duplicate_studio_project` byte a byte igual à homologação (md5 3447…4248) |
| Migration 45 aplicada na homologação | PASS — coluna, gatilho, `update(captions)` para authenticated, anon sem execução; 25 projetos intactos |
| Transcrever (Groq `whisper-large-v3-turbo`) | PASS — 14 trechos com timestamps em 3 s (latência do provedor 1,5 s) |
| Transcrever de novo o mesmo vídeo | PASS — cache por sha256: 1 único job, sem nova cobrança |
| Análise de cortes por IA (`openai/gpt-oss-20b`, JSON validado) | PASS — 4 sugestões da IA, todas 12–15 s (alvo 15), começo/fim de frase |
| Aprovar 2 → gerar | PASS — 2 MP4 em 48 s; H.264 1080×1920 + AAC; vídeo 13,033 s × áudio 13,056 s |
| Burn-in | PASS — quadro em 3 s mostra "VOCÊ SABIA QUE 80% DO RESULTADO" alinhado ao trecho de 20–33 s da origem |
| Legendas no projeto do corte | PASS — 4 trechos; edição → "Salvas" → persiste após recarregar |
| Isolamento (beta4, REST com token próprio) | PASS — leitura de `captions` 0 linhas; PATCH 0 linhas afetadas; 0 transcrições visíveis |
| Erros de JavaScript | 0 |

### Homologação anterior, sem IA (deploy `dpl_2USc1JfZ8xNfVFguN9YewdYDbwRm`)
| Cenário (conta) | Resultado |
|---|---|
| Upload real long-talk.mp4 70 s pela Biblioteca (beta1) | PASS — `ready`, 1280×720, 70 000 ms |
| Transcrever com Groq desligada | PASS — 503, mensagem "A transcrição ainda não está disponível neste ambiente.", sem custo |
| Importar SRT (14 trechos) → 4 candidatos de 15 s | PASS |
| Aprovar 2 e gerar | PASS — 2 MP4 em 42 s; ffprobe: H.264 1080×1920 + AAC, 14,6 s; `source_studio_id` preenchido |
| Projeto do corte no Studio: 9:16 → 1:1 | PASS — razão do canvas 0,5627 → 1,0 |
| Celular 390 px | PASS — sem rolagem horizontal |
| Erros de JavaScript | 0 |
| Leitor (beta3) | PASS — Transcrever e Encontrar cortes desabilitados |
| Isolamento (beta4 → rotas/IDs da beta1) | PASS — 404 em Auto Clips, Studio, Composer e com IDs no próprio workspace |
| Exclusão da conta descartável beta5 | PASS — 4,1 s, `/login?notice=account-deleted`; token antigo 403, refresh 400, novo login 400; usuário e workspace removidos |

Scripts: `z50/autoclips-homolog.cjs`, `z50/iso.cjs`, `z50/beta35.cjs` (scratchpad da sessão; senha lida de arquivo, nunca impressa).

## 4. Bugs e riscos

| # | Item | Gravidade | Situação |
|---|---|---|---|
| R1 | Envio interrompido deixa registro `uploading` | Baixa | **Sem correção necessária**: o worker (`expireStaleUploads`, ativo na homologação — heartbeat 16/12) apaga o registro e o arquivo após `upload_expires_at` (24 h), com teste automatizado; reenviar o mesmo arquivo retoma o envio. O registro não aparece na grade nem conta como duplicado. A versão anterior deste relatório dizia que não havia limpeza: estava errada |
| R2 | Exportação depende de WebCodecs do navegador; aparelhos sem H.264 encoder recebem erro `no_encoder_size` | Média | Tratado com mensagem e resoluções desabilitadas; Firefox/Safari antigos não exportam |
| R3 | Lote do Auto Clips roda no navegador; vídeos longos (> 30 min) pesam memória | Média | Limite de extração 1 800 s; lote ≤ 10, sequencial, cancelável |
| R4 | Candidatos heurísticos podem escolher trechos sem gancho | Baixa | Usuário aprova/ajusta; nada é gerado sem aprovação |
| R5 | Mídia enviada à lixeira bloqueia salvar legendas do projeto que ainda tem a trilha dela | Baixa | Gatilho recusa (42501); remover a trilha no painel resolve |
| R7 | Teto acumulado de transcrição é do AMBIENTE (600 s), não renovável | Baixa | Intencional na homologação; ao esgotar, a rota recusa com `total_limit` |
| R6 | Pontuação mal interpretada como previsão | Baixa | Disclaimer `CLIP_SCORE_DISCLAIMER` na tela |

Nenhum bug de segurança encontrado no sprint.

## 5. Migrations pendentes

| Migration | Ambiente | Situação |
|---|---|---|
| `20261222000045_studio_captions.sql` | homologação | **Aplicada em 16/12** — coluna `captions jsonb` (≤ 512 KB), gatilho de validação (≤ 60 trilhas, mídias do mesmo workspace), `grant update(captions)`, cópia na duplicação. Rollback: `docs/rollback/20261222000045_down.sql` |
| 40–45 | produção | Fora do escopo; não avaliado |

## 6. Custos e limites
- Groq Whisper `whisper-large-v3-turbo`: US$ 0,04/hora de áudio, cobrança mínima de 10 s por requisição. Cota da migration 43: 600 s totais por workspace no período configurado; orçamento IA 500 000 micros/dia.
- Arquivo de áudio para transcrição ≤ 24 MB (M4A mono 16 kHz ≈ 3 h).
- Exportação: custo zero de servidor (navegador). Armazenamento: MP4 de 15 s ≈ 2–4 MB.
- **Limites ativos na homologação**:
  - Transcrição: teto acumulado de 600 s para o ambiente inteiro, contador que nunca é devolvido. Como é a soma de todos os workspaces, cada workspace fica limitado a ≤ 600 s na vida toda.
  - Também: concorrência 1 por usuário (com trava), 3 pedidos/min por usuário, 8/min e 80/dia no global, 3 600 s/dia no global e cache por versão do arquivo.
  - Tudo isso soma ao orçamento diário global de IA de 500 000 micros (US$ 0,50).
  - Análise de cortes: entra nas cotas da IA de texto (8 pedidos/dia por usuário, 15 por workspace, 45 no global, 7 000 tokens/min, mesmo orçamento global), com entrada ≤ 10 mil caracteres e saída ≤ 1 500 tokens.
  - Ao atingir qualquer limite, o pedido é recusado antes de chegar ao provedor.
- **Consumo real da Groq em 16/12**: transcrição de 71 s faturáveis, ≈ US$ 0,0008. Análise de IA: 779 tokens de entrada + 568 de saída = 337 micros (US$ 0,00034). **Total ≈ US$ 0,0011.** Usado do teto de transcrição: 71/600 s.
- Chaves: a `GROQ_API_KEY` já estava no ambiente de homologação da Vercel e não foi lida nem impressa. Variáveis novas: `TRANSCRIBE_ENABLED=1` e `CLIPS_AI_ENABLED=1`, só no projeto de homologação. A rota não registra áudio, texto, prompt nem resposta.
- **Para desligar** (reversível): remover essas duas variáveis e reimplantar, ou rodar `update transcribe_settings set enabled=false`.

## 7. O que está realmente utilizável hoje (homologação)
1. Editor do Studio completo com os 4 formatos e exportação MP4 real.
2. Legendas automáticas: Transcrever (Groq) → editar texto/tempo/estilo → salvas no projeto → burn-in no MP4.
3. Auto Clips completo: vídeo → transcrição → sugestões da IA (ou heurística) → aprovar/ajustar → MP4 verticais com legenda na Biblioteca → Composer manual (nada é publicado).

## 8. Próximos passos
1. Beta fechado com usuários reais na homologação, com o teto de 600 s; acompanhar `transcribe_settings.total_seconds_used` e `ai_requests`.
2. Antes de produção (exige nova autorização): plano de migrations 40–45, chave Groq própria de produção, tetos por plano em vez do teto do ambiente.
3. Melhorias: legendas no desfazer/refazer, várias trilhas de vídeo (PiP), análise de IA em janelas para vídeos longos.
