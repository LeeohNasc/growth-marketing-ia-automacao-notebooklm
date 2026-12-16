# Zellon AI 5.0 — relatório de release (homologação)

Data: 16/12/2026 · Branch `claude/zellon-redesign` (PR #35, rascunho, **sem merge**) · Homologação: https://criaflow-demo.vercel.app (Supabase `oejdfucnvrsusdbjkfmm`) · **Deploy RC3: `dpl_AZQgkBA3krF8thrm6Vbdes8U2K4S`** (RC2 `dpl_5xe3jwjN8sTGVtaeR5dBQsicahcS`, RC1 `dpl_C9BTQC5TwLj59CCdo6985pVq7r3J`)

Produção, Stripe, orçamento de IA e redes sociais **não foram tocados** em nenhuma RC.

## Decisão GO/NO-GO (RC3)

| Escopo | Decisão | Motivo |
|---|---|---|
| RC3 em homologação / beta fechado | **GO** | Todas as suítes verdes; 4 pendências da RC2 corrigidas e validadas no navegador real; isolamento ok; 0 chamadas pagas nesta rodada |
| Produção | **NO-GO até as decisões comerciais abaixo** | Não é bloqueio técnico de código: (1) o histórico de migrations de produção não pôde ser lido nesta sessão (acesso negado), então a lista do que falta aplicar lá não está confirmada; (2) a produção precisa de chave Groq própria e de limites globais de IA dimensionados, porque os da homologação (US$ 0,50/dia, 45 pedidos/dia) não sustentam clientes pagantes; (3) os valores das cotas por plano não foram aprovados |

### Decisões comerciais necessárias (responsável pelo produto)
1. **Cotas mensais por plano**: aprovar ou ajustar a proposta (Starter 50 créditos/30 min, Pro 300/120, Business 1000/400, Premium 3000/1200). O custo está na tabela abaixo.
2. **Ligar a migration 46 e `enforce_plan_quotas`**: em que data e em qual ambiente. Sem valores nos planos, ligar a chave não limita nada.
3. **Planos ativos v1 (Starter, Pro, Agency)**: são imutáveis e hoje não têm cota. Decidir entre ativar as versões v2 com cota para novos assinantes e o tratamento dos atuais (migrar, ou manter sem limite até renovar).
4. **Agency** não tem proposta de cota: definir.
5. **Teto global de IA em produção**: orçamento diário (homologação US$ 0,50) e pedidos/dia (homologação 45). Com 100 clientes Pro usando 50% da cota, o custo médio é ≈ US$ 10/mês, e no pior caso ≈ US$ 53/mês.
6. **Preços Stripe**: as versões novas exigem preço correspondente. Nada foi criado.
7. **Chave Groq de produção**: precisa de conta e faturamento próprios, sem reaproveitar a chave da homologação.

## RC3 — 16/12/2026 (a partir de `fd544b7`)

| # | Item | Status | Evidência | Commit |
|---|---|---|---|---|
| 1 | Limitador na mixagem | **Concluído** | `PeakLimiter` (domínio `studio/audio.ts`): pico estéreo vinculado, teto −1 dBFS, ataque instantâneo, liberação de 150 ms, **sem atraso** (não desloca o áudio). Abaixo do teto, a amostra sai idêntica bit a bit. Substitui o corte seco (clamp) da exportação. 4 testes de unidade. **Render real**: com as trilhas somadas e saturadas (volumes 2×, master 2×, normalização +12 dB), o pico no MP4 é −0,71 dBFS (a RC2 media 0,0 dBFS); o 880 Hz da 2ª trilha sobe de −37 para −17 dB exatamente na entrada, e o 440 Hz principal fica em −5 dB. O vídeo (vermelho → azul) e o áudio entram juntos em 1,0 s (`docs/evidencias/rc3/limitador-render.txt`) | `1eb9518` |
| 2 | "Aprovado" em rascunho no Calendário | **Corrigido** | O estado editorial `approved` sem publicação passa a aparecer como "Rascunho" (selo neutro) na lista, no mês e na prévia do feed. Homologação: campanha temporária criada, aparece como Rascunho e sem "Aprovado"; depois arquivada | `1eb9518` |
| 3 | Seleção da 2ª trilha ao recarregar | **Corrigido** | Ao abrir, ou se o clipe selecionado sumir, o editor seleciona o clipe ativo no tempo atual ou o primeiro. Homologação: os controles de PiP aparecem sem nenhum clique (tamanho 0,5) | `1eb9518` |
| 4 | Identificação de publicações rápidas | **Corrigido, sem mudar o modelo** | Lista de campanhas: selo "Publicação rápida" + nomes dos perfis no lugar do modo. Filtros da Fila e do Calendário: nomes repetidos recebem o sufixo `· #abcd` (id curto). Homologação: 3 selos; 3 opções distintas no filtro (antes, 2 iguais) | `1eb9518` |
| 5 | Sincronia das duas trilhas | **Validada** | **Exportação**: decodificação quadro a quadro; a entrada da 2ª trilha cai no mesmo quadro e na mesma amostra (teste acima e os 4 do `studio-overlay`). **Prévia (homologação, Chromium)**: 14 amostras durante a reprodução com desvio constante de −0,076 a −0,078 s (a 2ª trilha ≈ 2 quadros atrás), abaixo do limiar de correção de 0,3 s e do limite de 0,15 s do teste | `1eb9518` |
| 6 | Planos e custo das cotas | **Revisado, sem ativar** | Ver "Custos" | — |
| 7 | Ordem das migrations | **Verificada** | Banco local limpo com 1–45, depois 47 e por fim 46: ambas OK; testes de cotas e do Studio 16/16; `enforce_plan_quotas=false`. A 46 e a 47 mexem em objetos independentes (46: `plans`/`usage_ledger`/rotas de IA; 47: guarda de `studio_projects`), então aplicar 46 depois de 47 é seguro | — |
| 8 | Regressão | **PASS** | Ver tabela de testes | `1eb9518` |
| 9 | Relatório | **Atualizado** | Descrições da RC1 que ficaram falsas (PiP "não implementado", worker "163" sem ressalva, deploy antigo, pendências já resolvidas) foram removidas; o histórico está no fim | este commit |
| 10 | Deploy | **Só na homologação** | `criaflow-demo` → `dpl_AZQgkBA3krF8thrm6Vbdes8U2K4S` READY e promovido; `/login` 200 | — |

**Decisão consciente (não é bug):** a prévia ao vivo **não** tem limitador. O `DynamicsCompressorNode` do navegador aplica ganho de compensação e alteraria o volume percebido na prévia em relação ao arquivo. Na prévia, uma soma acima de 0 dBFS pode clipar no alto-falante; **o arquivo final não clipa**.

### Testes executados (RC3, commit `1eb9518`)
| Suíte | Resultado |
|---|---|
| Domínio (vitest) | 337/337 (inclui 4 do limitador) |
| Conectores | 79/79 |
| Banco/RLS (`scripts/test-db.sh`, migrations 1–47) | DB 321/321; rotas 33/33; worker 163 + 5 ignorados |
| Web: tsc, eslint, `next build` | 0 erros, 0 avisos, OK |
| E2E do app (Playwright, desktop + celular) | 96 PASS, 4 ignorados |
| Render real (Playwright + ffprobe/ffmpeg) | 72 PASS, 6 ignorados (dependem de máquina ou codec), 0 falhas; inclui áudio, 2ª trilha, limitador, legendas, formatos e exportações de 1 e 3 min |
| Benchmark de textos | Exportação +1,7% com 3 textos (limite 15%); prévia com 10 textos p95 3,5 ms/quadro (orçamento 18,2 ms) |
| Homologação no navegador (`docs/evidencias/rc3/result.json`) | 7/7 PASS: seleção da 2ª trilha, sincronia da prévia, selo e filtro de publicação rápida, rascunho no Calendário, limpeza e 0 erros JS/5xx |
| Isolamento (beta4 → beta1) | Studio 404 (2 rotas), Auto Clips 404, rota de cortes com workspace alheio 400 |
| Consumo pago na rodada | 0 pedidos de IA nas últimas 3 h (consulta a `ai_requests`) |

Dados de teste: campanha "RC3 Rascunho" (fev/2027) arquivada; conta simulada removida (conferido no banco).

## Custos operacionais das cotas (item 6)

**Fonte:** `ai_requests` e `transcribe_jobs` da homologação. São custos calculados pelo app com a tabela de preços configurada, **não conferidos com fatura** da Groq. A amostra é pequena (57 pedidos de texto ok, 1 transcrição); trate os números como ordem de grandeza.

| Recurso | Média observada | Pior caso observado |
|---|---|---|
| IA de texto (1 crédito = 1 pedido) | ≈ 699 micros/pedido (US$ 0,0007) | 3 530 micros (agente com `gpt-oss-120b`) |
| Transcrição | ≈ 667 micros/min (US$ 0,04/h) | Cobrança mínima de 10 s por pedido |

| Plano (proposta) | Créditos/mês | Custo médio a 100% | Pior caso a 100% | Minutos/mês | Custo dos minutos |
|---|---|---|---|---|---|
| Starter | 50 | US$ 0,035 | US$ 0,18 | 30 | US$ 0,02 |
| Pro | 300 | US$ 0,21 | US$ 1,06 | 120 | US$ 0,08 |
| Business | 1000 | US$ 0,70 | US$ 3,53 | 400 | US$ 0,27 |
| Premium | 3000 | US$ 2,10 | US$ 10,59 | 1200 | US$ 0,80 |

Leitura: o custo direto de IA por cliente é baixo em relação a qualquer preço de assinatura plausível; o risco real é **abuso ou loop** sem teto global, e não o custo médio. Uma análise do Auto Clips com IA em janelas pode consumir até 12 créditos. **Premissas a validar antes de fixar preço:** preços atuais da Groq, mistura real de modelos em uso (o 120b custa ≈ 2,3× o 20b) e câmbio/impostos.

Planos na homologação: ativos Starter v1, Pro v1 e Agency v1; rascunhos Business v1, Premium v1 e Pro v2. Nenhum define `ai_credits_month` ou `video_processing_minutes_month`. Workspaces: 10 Starter (sem assinatura) e 2 Pro.

## Checklist definitivo de implantação em produção (exige autorização expressa)

**Pré-requisitos (bloqueiam a implantação):** decisões comerciais 1–7 tomadas; janela de manutenção definida; responsável presente.

1. **Backup**: backup lógico completo do banco de produção (`pg_dump` do schema `public` + dados) e confirmação do PITR do Supabase. Guardar fora do repositório. Testar a restauração num projeto descartável, **nunca** sobre produção.
2. **Comparar migrations por NOME**, e não por versão: o histórico remoto grava o horário da aplicação, não o número do arquivo. Listar `supabase_migrations.schema_migrations.name` da produção e comparar com `supabase/migrations/*`. Aplicar só as ausentes, na ordem do número do arquivo.
3. **Ordem de 40 a 47**: 40, 41, 42, 43, 44, 45, 47 e depois 46 (validado localmente; 46 depois de 47 é seguro). Para cada uma: aplicar → rodar as consultas de verificação da migration → registrar. Rollbacks em `docs/rollback/2026122x0000NN_down.sql`.
4. **Antes da 47**: rodar, como foi feito na homologação, uma consulta (a escrever na janela; não há script pronto) que conta projetos com mídia de outro workspace, imagem como vídeo ou mídia na lixeira; precisa dar 0. Se não der, parar.
5. **46 aplicada com `enforce_plan_quotas=false`**. Os valores (`docs/rollout/plan_quotas_config.sql`) só entram após a decisão comercial, e a chave só é ligada depois de 24 h de `usage_ledger` em observação.
6. **`ai_settings` e `transcribe_settings` da produção**: definir os tetos globais aprovados (orçamento diário, pedidos/dia, tokens/min). **Não copiar** os valores da homologação.
7. **Vercel (projeto de produção)**: `GROQ_API_KEY` própria de produção, `AI_SERVER_KEY`, `TRANSCRIBE_ENABLED`/`CLIPS_AI_ENABLED` (começar desligados), Supabase da produção, Stripe live, `TOKEN_ENCRYPTION_KEYS`, `AUTH_RATE_SECRET`, Meta/Instagram/Zernio. Conferir que **nenhuma** credencial da homologação está na produção e vice-versa.
8. **Merge do PR #35 na `main`** (só com autorização), build de produção e deploy de prévia; smoke test na prévia antes de promover.
9. **Smoke test pós-promoção**: login; Início; Biblioteca (upload pequeno); Studio (abrir, PiP, exportar 5 s); Calendário (rascunho mostra "Rascunho"); Campanhas (selo de publicação rápida); Assinatura (página carrega, **sem checkout**); 0 erros 5xx nos logs por 30 min.
10. **Ligar a IA** (`TRANSCRIBE_ENABLED=1`, `CLIPS_AI_ENABLED=1`) só depois do item 9, e monitorar `ai_requests` e o custo diário nas primeiras 48 h.
11. **Rollback**: app → promover o deploy anterior na Vercel (instantâneo); banco → rollbacks na ordem inversa (46 → 47 → 45 …), só se o app anterior não for compatível. A 47 e a 45 são aditivas, então o app anterior funciona com elas aplicadas.

## Riscos que permanecem

| Risco | Gravidade | Situação |
|---|---|---|
| Prévia sem limitador: uma soma alta pode clipar no alto-falante | Baixa | Decisão consciente; o arquivo final é limitado |
| Prévia da 2ª trilha ≈ 77 ms atrás da principal (Chromium, homologação) | Baixa | Abaixo da percepção típica de dessincronia em vídeo sobreposto; em aparelhos fracos pode aumentar até a correção de 0,3 s; o arquivo final é exato |
| Exportação depende de WebCodecs (Firefox e Safari antigos não exportam) | Média | Mensagem clara e resoluções desabilitadas |
| Lote do Auto Clips roda no navegador; vídeos longos pesam memória | Média | Extração ≤ 1 800 s; lote ≤ 10, sequencial e cancelável |
| Mídia na lixeira bloqueia salvar o projeto que ainda a usa | Baixa | Gatilho recusa (42501); remover a trilha resolve |
| Teto de transcrição da homologação é do ambiente (600 s, não renovável; 71 s usados) | Baixa | Intencional; em produção, substituir por cota por plano |
| Benchmark de exportação é sensível à carga da máquina | Baixa | Não rodar junto com build ou deploy |
| Histórico de migrations da produção não verificado | **Alta para o deploy** | Passo 2 do checklist |

## Funcionalidades da 5.0 (estado real)
- **Studio**: cortar, dividir, aparar, reordenar, desfazer/refazer, zoom, áudio (volume > 100%, fades, master, LUFS, **limitador na exportação**), filtros, textos com fontes OFL, legendas com burn-in, marca d'água, 4 formatos, **2ª trilha de vídeo (PiP e tela dividida)**, autosave e exportação MP4 H.264/AAC.
- **Legendas**: transcrição Groq (só na homologação), edição, estilos, SRT/VTT.
- **Auto Clips**: transcrição → sugestões por IA (janelas, até 12) ou heurística → aprovar/ajustar → MP4 verticais na Biblioteca → Composer (nada é publicado sozinho).
- **Fora do escopo 5.0**: enquadramento automático por rosto; mais de 2 trilhas de vídeo; legendas em tempo real.

---

## Histórico

### RC2 (texto original; os itens "não corrigidos" e o risco de saturação foram resolvidos na RC3)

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


### RC1 — evidências com Groq real (histórico)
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

#### Homologação anterior, sem IA (deploy `dpl_2USc1JfZ8xNfVFguN9YewdYDbwRm`)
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

