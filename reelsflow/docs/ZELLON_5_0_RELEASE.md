# Zellon AI 5.0 — relatório de release (homologação)

Data: 16/12/2026 · Branch `claude/zellon-redesign` (PR #35, rascunho) · Homologação: https://criaflow-demo.vercel.app (Supabase `oejdfucnvrsusdbjkfmm`) · Deploy RC2: `dpl_5xe3jwjN8sTGVtaeR5dBQsicahcS` (RC1: `dpl_C9BTQC5TwLj59CCdo6985pVq7r3J`)

## RC2 — 16/12/2026 (a partir de `64776fd`)

Deploy da homologação: `dpl_5xe3jwjN8sTGVtaeR5dBQsicahcS` (promovido em `criaflow-demo`). Supabase `oejdfucnvrsusdbjkfmm` com a migration 47 aplicada. Produção, Stripe, redes sociais e orçamento de IA **não foram tocados**.

| Item | Status | Evidência | Commit | Pendência real |
|---|---|---|---|---|
| 1 2ª trilha de vídeo (PiP e tela dividida) | **Concluída** | Domínio `studio/overlay.ts` (normaliza, impede sobreposição entre clipes da trilha, prende ao fim do projeto) + 7 testes; render com 2º decodificador por quadro e mixagem do áudio (volume, mudo, rampa de 50 ms); prévia sincronizada com elemento de vídeo próprio (corrige desvio > 0,3 s); painel com PiP (X, Y, tamanho), tela dividida (cima, baixo, esquerda, direita), zoom, deslocamento, início, entrada, saída, volume e mudo; faixa própria na linha do tempo com arrastar; desfazer/refazer; autosave | `ee86409` | O áudio somado pode saturar: pico de 0,0 dBFS no MP4 real com a 2ª trilha a 60%; não há limitador na soma (ver riscos) |
| 2 Render final com todas as camadas | **Concluída** | Render real 3/3: PiP (cor por pixel dentro e fora da caixa em 4 instantes; tom de 880 Hz a −91 dB antes, −24,2 dB durante, −91 dB depois); tela dividida 9:16 e 16:9 (1280×720); 2 vídeos + texto + marca d'água + legenda no mesmo quadro. **Homologação real** (beta1): MP4 H.264 1080×1920 30 fps + AAC, 17,0 s, exportado em 19 s; quadro em 1,5 s mostra principal + PiP + texto + legenda + marca; em 6 s, sem PiP; áudio −18,2 dB com a 2ª trilha e −22,0 dB sem | `ee86409` | — |
| Migration 47 (guarda do banco) | **Aplicada na homologação** | Clipes e 2ª trilha precisam ser vídeos ativos do mesmo workspace; marca d'água, imagem ativa do mesmo workspace; no máximo 20 sobreposições. Teste de banco: válido; vídeo alheio, imagem como vídeo e vídeo como marca dão 42501; não-UUID, 21 itens e tipo errado dão 22023; viewer altera 0 linhas; item na lixeira dá 42501. Local: aplicar, reverter e reaplicar OK. Homolog: hashes iguais aos locais (guard `92fb2369…`, ids `664c7d2b…`); 29 projetos intactos; o único projeto com marca d'água já era compatível | `ee86409` | Rollback em `docs/rollback/20261224000047_down.sql`. A guarda que estava na homologação diferia da mig 28 só por um comentário (`-- valida o formato…`), então o rollback é funcionalmente idêntico |
| 3 Migration 46 + cotas por plano | **Revisada e preparada (desligada)** | Lógica conferida: reserva no mesmo commit, ok/timeout confirma, erro libera e "confirmar sem reserva" registra o consumo ao ligar a chave no meio do caminho. **Achado:** nenhum plano define `ai_credits_month` nem `video_processing_minutes_month`, e chave ausente significa sem limite, então ligar só a chave hoje não limitaria nada. Proposta em `docs/rollout/plan_quotas_config.sql`: só versões rascunho; Starter v2 = v1 + 50 créditos/30 min; Pro v2 300/120; Business 1000/400; Premium 3000/1200. Local: aplicar e rollback com hash idêntico | `232adaa` | **Não aplicada.** Valores são sugestão e precisam de aprovação comercial. Planos ativos (Starter, Pro e Agency v1) são imutáveis e só passam a ter cota com versão nova ativada |
| 4 Auditoria manual (Campanhas, Calendário, Agendamento, Contas, Billing) | **Concluída** | Navegador real na homologação, desktop 1440 e celular 390, contas beta1 (dona), beta3 (viewer) e beta4 (outro workspace). Sem P0; isolamento beta4 → beta1 com 404 em 10 URLs; 0 erros de JS ou 5xx. Só conta simulada, removida no fim; nenhum OAuth, publicação ou checkout | — | Dados de teste deixados: 4 campanhas arquivadas e 6 publicações canceladas (jan/2027) no workspace beta1 |
| 5 Correções | **Concluída (8 de 10)** | P1-1: campanha encerrada sem nada publicado mostrava "Concluída" e agora mostra "Encerrada sem publicações". P2-1: viewer via o formulário de Nova campanha e de Adicionar vídeos e agora vê o aviso de somente leitura. P2-3: campanha arquivada mostrava "Pontos de atenção". P2-4: termos alinhados ("Em andamento", "A publicar", "Todas, exceto canceladas"). P2-5: data da Lista do Calendário saía com maiúsculas. P2-6: "Fechar menu" em fichas. P2-7: erros da Nova campanha apareciam um por vez. P2-8: texto citava administrador para a dona | `da0cdf7` | P2-2 (publicações rápidas listadas como campanhas, com nomes repetidos) e o cartão "Aprovado" no Calendário para rascunho **não corrigidos**: exigem mudança de modelo e de navegação, fora do "sem redesign" |
| 6 Regressão | **PASS** | Domínio 333/333; conectores 79/79; banco 321/321; rotas 33/33; worker 163 + 5 ignorados; tsc 0; eslint 0; `next build` OK; render real 71 + 6 ignorados (ver nota); E2E do app 96 PASS + 4 ignorados; isolamento: beta4 → projeto e Auto Clips da beta1 dá 404, e a rota de cortes com workspace alheio dá 400 | `232adaa` | — |
| 7 Benchmark instável | **Revalidado** | Custo de 3 textos na exportação: passou 4/4 (1 na suíte completa e 3 isoladas), acréscimo −0,2%, +0,8% e −1,5% (limite 15%); prévia com 10 textos p95 3,4–3,7 ms/quadro (orçamento 18,2 ms) | — | Continua sensível à carga da máquina; não rodar junto com build ou deploy |
| 8 Deploy | **Feito, só na homologação** | `criaflow-demo` → `dpl_5xe3jwjN8sTGVtaeR5dBQsicahcS`, `/login` 200 | — | — |

**Fluxo real da 2ª trilha na homologação** (capturas em `docs/evidencias/rc2/`) (beta1, projeto `ff6b17cd…`, roteiro `ov-flow`): "Sobrepor" cria o clipe na 2ª trilha (PASS); tela dividida, desfazer e refazer (PASS); PiP com tamanho 0,5, volume 0,6 e saída em 3 s (PASS); texto "RC2 DUAS TRILHAS"; recarregar mantém tudo, conferido também no banco (PASS); exportar para a Biblioteca em 19 s e baixar o MP4 (PASS); celular 390 px com 0 px de rolagem horizontal (PASS); 0 chamadas pagas; 0 erros de JS. Detalhe de usabilidade: depois de recarregar, nenhum clipe da 2ª trilha vem selecionado, e é preciso clicar na lista para ver os controles.

**Notas honestas sobre testes:**
- O teste de imagem do worker (`image.test.ts`) **falhava também no commit da RC1**: 4 falhas reproduzidas em `64776fd`. Ele dependia da fila global de análises, que os testes de banco deixam cheia; o worker pega só 2 por ciclo. O relatório da RC1 ("worker 163") não reflete isso. Corrigido o isolamento do teste, sem alterar o worker.
- Na suíte de render, 11 testes de layout falharam na primeira rodada porque o harness copia o CSS de `.next` e eu tinha apagado `.next` para o deploy (`app.css` com 0 bytes). Depois de refazer o build, os 19 testes de `editor` e `layout` passaram. Não foi defeito de produto.

**Riscos que permanecem (RC2):**
1. Saturação do áudio somado: a 2ª trilha com volume alto sobre uma fala principal pode clipar (pico de 0 dBFS medido). Mitigação sugerida: limitador ou normalização na soma; o padrão da 2ª trilha é volume 0, o que reduz o risco.
2. A prévia da 2ª trilha usa um segundo `<video>`, sincronizado por correção de desvio (> 0,3 s). Em aparelhos fracos a PiP pode ficar alguns quadros atrás na prévia; o arquivo final não é afetado (usa decodificação quadro a quadro).
3. Cotas por plano: continuam desligadas e sem valores aprovados.

## 0. Release Candidate — estado para retomar (atualizado 16/12 18:20 UTC)

| Etapa | Status | Testes / evidência | Commit | Bloqueio | Próxima ação |
|---|---|---|---|---|---|
| 5 IA e testes | **Concluída** | Rota de cortes com provedor simulado: 17/17 (auth, origem, corpo, isolamento, viewer, JSON inválido, timestamps fora, 500, timeout com custo estimado, 429 com e sem retry, cache/idempotência por usuário, concorrência, cotas, orçamento) + cliente em janelas | `4dcf722` | — | — |
| 6 Auto Clips Pro | **Concluída** | IA em janelas de 10 mil caracteres com sobreposição (até 12; tempos absolutos; teste com transcrição de 70 min, cortes após 3000 s); dedupe por sobreposição; destinos Reels/Shorts/TikTok/Feed; lote; cancelar | `4dcf722`, `ad88649` | — | — |
| 7 Controle de consumo | **Preparada (local)** | Migration 46: cotas mensais por plano (`ai_credits_month`, `video_processing_minutes_month`) via `usage_ledger`, reserva atômica idempotente, erro libera, ok/timeout confirma; **desligada por padrão** (`enforce_plan_quotas=false`); apply→rollback→reapply OK; DB 320/320 | `85337f7` | Aplicar só com autorização (não foi aplicada na homologação; o código não depende dela) | Definir valores comerciais por plano |
| 8 Legendas Pro | **Concluída** | Transcrição real (16/12), editor, estilos, posição, desfazer/refazer, SRT+VTT, burn-in, persistência — revalidado no fluxo RC | `cd9b81c` | — | — |
| 9 Studio Pro | **Parcial** | Marca d'água nova (imagem da Biblioteca; canto/tamanho/opacidade; render real: opacidade 50% Δ≤1). Existentes: cortar/dividir/reordenar, zoom/enquadramento, áudio, textos, legendas, desfazer, autosave, 4 formatos | `0a4121e` | **PiP, tela dividida e várias trilhas de vídeo NÃO implementados** (exigem decodificar 2 vídeos por quadro na prévia e na exportação; não feito para não entregar algo simulado) | Implementar trilha de sobreposição no domínio + render |
| 10 Auditoria | **Parcial** | Regressão automatizada completa (abaixo); fluxo RC real; celular 390 px sem rolagem em 5 telas; isolamento beta4→beta1 404 | — | Campanhas/Calendário/Agendamento/Contas/Billing auditados só pelas suítes automatizadas (sem clique manual nesta rodada) | Rodada manual nessas áreas |
| 11 RC | **Concluída em homologação** | Ver §3 | `0a4121e` | — | Decisão do responsável |

### Fluxo RC real na homologação (beta1, sem nenhuma chamada paga)
| Passo | Resultado |
|---|---|
| Upload de imagem (logo) | PASS |
| Transcrição salva (cache, sem custo; contador continua 71/600 s) | PASS — 14 trechos |
| Auto Clips heurístico (IA desmarcada), destino TikTok, gerar | PASS — MP4 + projeto em 31 s |
| Studio: editar legenda → desfazer → refazer | PASS |
| Baixar VTT | PASS (WEBVTT, contém a edição) |
| Marca d'água canto superior direito; recarregar | PASS — marca e legenda persistem |
| Exportar → Biblioteca | PASS em 26 s; ffprobe H.264 1080×1920 + AAC, 17 s; quadro mostra marca no canto e legenda editada na zona do TikTok |
| Celular 390 px (Início, Biblioteca, Studio, Auto Clips, editor) | PASS — 0 px de rolagem horizontal |
| Rotas pagas chamadas | 0 (última IA 16:59 UTC, antes do fluxo; custo do dia 2 256 micros = US$ 0,0023) |
| Erros JS | 0 |
| Isolamento beta4 → projeto/Auto Clips da beta1 | 404; POST na rota de cortes com workspace alheio recusado (400) antes do provedor |

A análise por IA real não foi repetida (regra: nenhuma chamada paga extra); está coberta pela evidência real de 16/12 (§3) e pelos 17 testes simulados.

Atualização 16/12 (autorização condicional): migration 45 aplicada **só na homologação**; Groq Whisper e análise de cortes por IA **ligadas só na homologação**. Produção intocada, sem merge, sem cobrança, sem publicação em rede social. Dados usados: contas descartáveis `beta1…beta5-15122226@exemplo.test`.

## 1. Decisão

| Item | Decisão |
|---|---|
| Studio (editor + exportação + formatos) | **GO para homologação/beta fechado** |
| Legendas (transcrição real, edição, salvamento, burn-in) | **GO para homologação/beta fechado** |
| Auto Clips com IA real | **GO para homologação/beta fechado** (com fallback heurístico) |
| Marca d'água + cotas por plano (preparadas) | **GO para homologação** (cotas desligadas) |
| Release Candidate 5.0 em homologação | **GO para beta fechado**, com PiP/tela dividida declarados como ausentes |
| Produção | **NO-GO** — migrations 40–46 não avaliadas em produção, sem chave Groq de produção, valores comerciais das cotas não definidos |

## 2. Funcionalidades

### Concluídas (código + testes reais)
- **Formatos M4**: 9:16, 1:1, 4:5, 16:9 mudam o tamanho real do canvas e do MP4 (não só CSS). Resoluções oferecidas conforme `canEncodeVideo` do aparelho; opções não codificáveis ficam desabilitadas.
- **Editor (M0–M3, já entregues)**: cortar/dividir (S), aparar, excluir, reordenar por arrastar, desfazer/refazer (Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y), zoom da timeline, volume >100 %, fades por clipe, master, normalização LUFS, filtros e cor, textos com fontes OFL, animações e camadas, autosave, foco (F), exportação MP4 H.264/AAC com progresso, erro e cancelamento, download e salvar na Biblioteca.
- **Legendas M5**: modelo por mídia em tempo de origem, mapeado pelos cortes (`captionsOnTimeline`); edição de texto e tempo, dividir/juntar/remover, 1 estilo por projeto com presets, destaque por palavra; mesma função de desenho na prévia e no MP4 (burn-in); importar/baixar SRT; extração de áudio M4A 16 kHz no navegador para vídeos MOV/grandes antes de transcrever.
- **Auto Clips**: escolher vídeo da Biblioteca → transcrição (salva, SRT ou Groq quando liberada) → durações 15/30/45/60 s → candidatos com início/fim/título/motivo/pontuação (com aviso de que não é previsão de viralização) → aprovar/descartar/ajustar início e fim (encaixe em limites de palavra) → enquadramento 9:16 manual → gerar lote (até 10, sequencial, cancelável) com legendas opcionais → MP4 na Biblioteca + projeto Studio editável + link "Enviar ao Composer" (não publica nada).
- Papéis: leitor vê a tela com ações desabilitadas; outro workspace recebe 404.

### Parciais / não feitas
- **Timeline multitrack livre / PiP / tela dividida**: não implementados. Há uma trilha de vídeo sequencial + música + textos + legendas + marca d'água.
- Análise por IA: até 12 janelas (≈ 120 mil caracteres, ~3 h de fala); acima disso o restante fica para a heurística, com aviso.
- Transcrição: arquivo ≤ 24 MB por pedido (vídeos maiores passam pela extração de áudio no navegador).
- Sem rastreamento de rosto/enquadramento automático (só manual).

## 3. Testes e evidências (todos executados)

| Suíte | Resultado |
|---|---|
| Domínio (vitest) | 22 arquivos, 326 PASS |
| Conectores | 79 PASS |
| Banco/RLS (`scripts/test-db.sh`, migrations até 46) | DB 320/320, rotas 33/33 (inclui cortes 17), worker 163 + 5 ignorados |
| Web tsc / eslint / `next build` | 0 erros / 0 avisos / build OK |
| E2E app (Playwright, desktop + celular) | 96 PASS, 4 ignorados |
| Render real (Playwright + ffprobe/ffmpeg) | 67 PASS + 1 benchmark de desempenho (custo de 3 textos 17,9% > 15%) que passou 2/2 ao repetir isolado (4,0% e 10,7%); variação da máquina, caminho sem alteração |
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
| `20261223000046_plan_ai_quotas.sql` | local | Preparada e testada (DB 8 testes); **não aplicada** em nenhum ambiente remoto. Rollback: `docs/rollback/20261223000046_down.sql` |
| 40–46 | produção | Fora do escopo; não avaliado |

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
3. Pendências reais: PiP/tela dividida/multitrilha de vídeo; valores comerciais das cotas por plano + aplicar migration 46 (com autorização); rodada manual em Campanhas/Calendário/Agendamento/Contas/Billing.
