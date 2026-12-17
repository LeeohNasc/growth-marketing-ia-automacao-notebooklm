# Zellon AI 5.1 — Smart Import RC1 (homologação)

16/12/2026 · Branch `claude/zellon-redesign` (PR #35, rascunho, sem merge) · Deploy `dpl_3h3kjHKZ9e6qfPPepVe3K4J7qHFD` (criaflow-demo) · Commits `cf92a97`, `23f5fdc` + este relatório. Produção, Stripe e orçamento de IA não foram tocados.

## O que funciona
| Origem | Comportamento |
|---|---|
| Upload | Inalterado (Biblioteca) |
| URL direta (https) | Baixa no servidor, valida MP4/MOV e duração (até 3 h), salva na Biblioteca |
| Google Drive | Link de arquivo **público** → download oficial (`drive.usercontent.google.com`); pasta ou arquivo privado → mensagem clara |
| Dropbox | Link de compartilhamento → `dl=1`; pasta → mensagem clara |
| YouTube / Shorts | **Só reconhecimento**: título, canal e miniatura pelo oEmbed oficial; duração só com `YOUTUBE_API_KEY` (não configurada). **Não baixa**: pede o original (YouTube Studio → Baixar) ou um link direto autorizado |

Depois do arquivo, reaproveita o caminho existente: `begin_media_upload` → Storage → `complete_media_upload` → job `probe` do worker → Auto Clips. No Auto Clips, a opção “transcrever e sugerir cortes ao terminar” (ligada por padrão, usa a cota) dispara a transcrição Groq e a análise por IA **uma única vez**. A edição no Studio e a exportação (Reels, TikTok, Shorts) são as mesmas da 5.0. A miniatura é gerada pela tela aberta; importação sem tela aberta fica sem miniatura, como um HEVC no Chrome.

## Segurança
- **Origem**: só https na porta 443, sem credenciais nem IP literal (decimal e hexadecimal inclusos), sem `localhost`, `.local` ou `.internal`.
- **SSRF**: o DNS é resolvido e **todos** os endereços precisam ser públicos (bloqueia RFC1918, loopback, link-local/metadados, CGNAT, ULA, NAT64, 6to4, Teredo, multicast e documentação). A conexão fica presa ao IP validado, o que evita DNS rebinding, e o TLS é verificado contra o nome. Cada redirecionamento (até 5) é revalidado do zero. Não há agente compartilhado nem cookies.
- **Limites**: 50 MB (limite do bucket e do plano), 3 h de duração, 200 s de download, 30 s ocioso. Cada workspace pode ter 2 importações em andamento e fazer 20 por dia.
- **Duplicados**: o mesmo link em andamento ou já importado reaproveita o pedido e o vídeo; o mesmo conteúdo (sha256) reaproveita o vídeo da Biblioteca.
- **Permissões**: só editor ou superior importa; viewer vê o andamento; outro workspace recebe 404; a tabela não aceita escrita direta; o andamento só pode ser informado por quem criou o pedido, com vídeo do mesmo workspace. Exige a mesma origem (CSRF). Download com a **sessão do usuário**, sem service_role.
- **Cancelamento**: marca no banco; o download para no próximo aviso de andamento. O envio já registrado é desfeito pelo fluxo existente.
- **Importação interrompida** (a função morreu): depois de 3 min parada vira falha `interrupted`; um envio pendente é limpo pelo worker em 24 h (já existente).

## Testes
| Suíte | Resultado |
|---|---|
| Domínio (inclui 45 do Smart Import: links, IPs, MP4, nomes) | 382/382 |
| Banco (`test-db.sh`, migrations 1–48; 5 novos de `media_imports`) | DB 326/326, rotas 33/33, worker 163 + 5 ignorados |
| Migration 48 local: aplicar → reverter → reaplicar | OK |
| tsc, eslint, `next build` | 0, 0, OK |
| E2E do app | 96 PASS, 4 ignorados |
| Homologação: segurança e reconhecimento (`evidencias/smart-import/sec-result.json`) | **25/25**: 9 entradas recusadas; DNS para 127.0.0.1 e 10.0.0.1 bloqueados; 3 redirecionamentos para endereços internos recusados (redirecionamento legítimo seguido); sem Origin 403; sem sessão 401; viewer 403; workspace alheio 404; YouTube título e miniatura, Shorts reconhecido, download recusado (409); Drive e Dropbox inexistentes com mensagem clara |
| Homologação: importação real pela tela (`imp-result.json`) | Prévia (MP4 0,8 MB) → importado em 8 s → worker deixou pronto em 46 s → selecionado → transcrição automática; o mesmo link reaproveita em 0,8 s; cancelar interrompe (16 KB de 21,7 MB, nenhum vídeo criado); campo também na Biblioteca; celular 390 px sem rolagem lateral |
| Homologação: pela API | 100 MB → `too_large`; `sample-5s.mp4` (2,8 MB) → pronto, bytes corretos |

Arquivos usados: Big Buck Bunny (`w3schools mov_bbb.mp4`, CC BY 3.0) e amostras gratuitas da samplelib.

**Bugs encontrados e corrigidos na rodada**: (1) `greatest(NULL, 0)` zerava o contador de bytes, corrigido na migration 48 e na homologação, com teste; (2) o processamento automático disparava 2 vezes, gastando 1 transcrição a mais (≈ US$ 0,0001), corrigido e revalidado com 1 transcrição e 1 análise.

**Comportamento anterior (não alterado)**: a rota de cortes responde 502 quando a IA não devolve cortes válidos, como num vídeo de 10 s sem fala; a tela usa a seleção heurística.

**Custo de IA na rodada**: 2 transcrições de 11 s + 3 análises ≈ 0,0006 US$. Teto de transcrição da homologação: +22 s.

## Limitações reais e decisões pendentes
1. **50 MB por vídeo**: é o limite do bucket no plano atual do Supabase. Vídeos longos de verdade (30–60 min em 720p ≈ 300–800 MB) **não cabem**. Subir o limite exige Supabase Pro e mudar `file_size_limit`, e o download no servidor teria de passar a ser em partes (TUS). É uma **decisão comercial**, com custo.
2. **Transcrição ≤ 24 MB de áudio por pedido** e teto da homologação de 600 s (≈ 507 s restantes).
3. **Duração do YouTube** só com chave da YouTube Data API (gratuita, com cota); não configurada.
4. Drive e Dropbox foram testados só com links inexistentes (mensagens). **Falta um teste real com um arquivo público seu** em cada serviço.
5. O download roda na função do servidor (`after()`, até 300 s), não no worker da Edge Function. Motivo: a Edge Function não permite fixar o IP da conexão (proteção contra rebinding). O processamento depois do arquivo usa o worker.

Rollback: `docs/rollback/20261225000048_down.sql` (vídeos importados permanecem na Biblioteca).

## RC2 — isolamento de origem no Auto Clips

Base: PR #36 (`fix/autoclips-source-isolation`), revisado e integrado (fast-forward) em `claude/zellon-redesign`. Depois: `7b86889` e o commit de rolagem do quadro.

- **Seletor de origem.** Três cartões exclusivos: Biblioteca, YouTube e Outro link. O cartão ativo tem borda roxa e fundo iluminado.
- **Biblioteca.** Busca sem diferenciar acentos, miniatura, título e duração. Vídeos ainda em análise aparecem bloqueados. Dá para enviar um novo arquivo pelo Uploader existente.
- **YouTube.**
  - Mostra título, canal, Shorts e duração (quando disponível) e tem o botão "Trocar link".
  - Prévia oficial `youtube-nocookie`, carregada só depois do clique. A CSP `frame-src` foi aberta apenas para esse domínio.
  - Estado "Aguardando arquivo original" com ações reais: YouTube Studio, enviar arquivo e link do Drive/Dropbox.
  - Nunca seleciona um vídeo da Biblioteca.
- **Isolamento.**
  - Cada troca de vídeo ou de origem abre uma nova época: aborta a análise de IA e descarta o download, a transcrição e a análise antigos.
  - Limpa o player, os cortes, os jobs e os erros.
  - O seletor fica bloqueado enquanto uma etapa roda.
- **Etapas.** As etapas 2 e 3 ficam desabilitadas (`fieldset`) sem um arquivo pronto. A etapa 4 só aparece com cortes. O cartão "Vídeo que será processado" mostra a origem.

**Validação**
- tsc 0, eslint 0, build OK, E2E 96 passaram (+4 ignorados).
- Homologação `dpl_HQnkju4hMsnGwZ9E76piYKfeuY1F`: **28/28 cenários** (`docs/evidencias/smart-import-rc2/cenarios.json`):
  - trocas Biblioteca↔YouTube↔Outro link;
  - troca rápida com a resposta do 1º link atrasada 3,5 s;
  - link inválido, cancelamento e importação concluída;
  - seletor bloqueado durante uma etapa;
  - viewer, celular 390 px;
  - exportação real de MP4 usando apenas o vídeo selecionado.

**Residual:** no celular, as instruções de "Aguardando arquivo original" aparecem abaixo das etapas 2 e 3, que estão desabilitadas.

## RC3 — celular, importação real pelo Drive e proposta para vídeos longos

### Correções
- **Ordem no celular.** O cartão do vídeo selecionado ou das instruções de importação ("Aguardando arquivo original") aparece logo após a etapa 1, antes das etapas bloqueadas.
  - Abaixo de 1024 px vai para a coluna da esquerda; no desktop continua à direita.
  - O cartão é renderizado uma única vez (`useSyncExternalStore` + `matchMedia`), sem DOM duplicado.
- **Porcentagem de progresso.** Quando a origem não envia o tamanho do arquivo durante o download (caso do Google Drive), o total passa a vir do tamanho medido na prévia.

### Validação com arquivos reais (homologação, workspace beta1)
Os arquivos são MP4 de câmera da conta dona do projeto, já compartilhados como "qualquer pessoa com o link". A transcrição automática ficou desligada nos testes.

| Cenário | Resultado |
|---|---|
| Drive 58,7 MB | Reconhecido (56 MB na prévia) e recusado antes de baixar, com o botão Importar bloqueado |
| Drive 37,8 MB | Importado em 11 s no servidor; pronto e selecionado em 74 s no total (a maior parte é a análise do worker) |
| Mesmo link de novo | Reaproveita a mesma mídia (1,8 s) |
| Outro formato do link do mesmo arquivo (`open?id=`) | Mesma mídia, sem cópia |
| Cancelamento logo após iniciar (46,1 MB) | Cancelado; nenhuma mídia selecionada |
| Outro workspace tentando importar no beta1 | HTTP 404; não vê a mídia |
| Celular 390 px | Instruções acima de "Transcrever" (YouTube e Biblioteca) |
| Progresso em porcentagem (Drive 41,9 MB) | **FALHOU / não demonstrado:** a tela mostrou só 0% e depois "Salvando" |

Observações:
- **Progresso:** a correção da porcentagem foi implantada, mas não consegui demonstrar a barra subindo em um arquivo real do Drive.
  - O servidor registra o andamento a cada 1,5 s e o download inteiro levou de 11 a 15 s, contando a espera do Google.
  - Hipótese, não confirmada: a transferência em si dura poucos segundos e termina entre duas leituras da tela.
  - O teste com link direto lento, feito no RC1, mostrou o andamento.
- Em um teste anterior, o clique de cancelar chegou tarde e o arquivo de 46,1 MB (C0008) terminou de importar. Ele ficou na Biblioteca do beta1, junto com C0009 e C0007.
- **Dropbox real não foi testado.** Não há conector do Dropbox nesta sessão e nenhum link foi informado. O caminho de código é o mesmo do link direto; só os erros de "não público" foram validados.

### Proposta técnica: arquivos de 100 MB, 500 MB e 1 GB
**Nada foi alterado na infraestrutura.** As fases 2 e 3 exigem autorização porque geram custo.

**Onde o sistema quebra hoje**

| Ponto | Limite atual | 100 MB | 500 MB | 1 GB |
|---|---|---|---|---|
| Storage Supabase (plano Free) | 50 MB por arquivo (doc oficial: Free 50 MB, Pro até 500 GB) | ✗ | ✗ | ✗ |
| Upload do computador | Já é retomável (TUS) | ✓ com Pro | ✓ com Pro | ✓ com Pro |
| Importação por link | Arquivo inteiro na memória da função; 200 s de prazo (`maxDuration` 300) | ⚠ | ✗ memória e tempo | ✗ |
| Transcrição | Áudio extraído no navegador a partir do vídeo inteiro; envio até 24 MB | ✓ | ⚠ memória no celular | ✗ celular, ⚠ desktop |
| Cortes (render) | O navegador baixa o original inteiro (custo de saída de dados a cada sessão) | ✓ | ⚠ | ✗ celular |

**Fase 1 — sem custo, pode ser feita agora**
1. **Importação em fluxo.** Ler a origem e enviar ao storage em partes de 6 MB por TUS. A memória fica constante, e o código já existe no Uploader.
2. **Importação em partes retomáveis.** `media_imports` ganha `offset` e `tus_url`. Cada execução (rota com `after()` ou o tick do worker) baixa uma faixa de 64–128 MB por `Range` e envia com `PATCH` no mesmo offset.
   - Uma falha continua do ponto onde parou e nenhuma execução passa de 300 s.
   - O pedido com `Range` funcionou no Drive (a prévia já usa) e no link direto.
3. **Limites por bytes.** Além do limite diário por quantidade, um limite de bytes importados por dia e por mês por workspace, ligado ao plano.
4. **Aviso no celular** para vídeos acima de ~200 MB: o processamento acontece no aparelho.

Tudo isso pode ser testado agora com arquivos menores que 50 MB.

**Fase 2 — exige plano Pro do Supabase (decisão comercial)**
1. Subir o limite global e o do bucket `media` para 1 GB, sem passar a 500 GB. O limite por plano já existe no app (`app.max_upload_bytes`).
2. **Transcrição só do áudio.** Extrair a trilha de áudio lendo apenas o índice e os trechos de áudio do MP4 por `Range` (demux em fluxo, ex.: mp4box.js), sem baixar o vídeo.
   - Áudio mono de baixa taxa tem cerca de 15 MB por hora.
   - Mandar em pedaços de até 24 MB para a rota atual, que já tem teto de segundos.
3. **Cortes só do trecho.** Baixar apenas as faixas de bytes do trecho escolhido (índice do MP4), em vez do original inteiro. Isso reduz o custo de saída de dados de 1 GB por sessão para poucos MB por corte.

**Fase 3 — opcional para 1 GB ou mais e para o celular: serviço de mídia no servidor**
- Um contêiner com ffmpeg (fila já existente → worker de mídia) que gera uma versão reduzida de edição (720p, ~1–2 Mbit/s) e o áudio para transcrição.
- O navegador passa a editar sobre a versão reduzida, e só a exportação final usa o original.
- É o único caminho robusto para o celular. Custa CPU por minuto de vídeo, e o fornecedor e o preço ainda precisam ser escolhidos e orçados.

**Controle de custos (vale para todas as fases)**
- Limites por plano para: bytes armazenados, bytes importados por mês, minutos de transcrição (o teto e as cotas já existem) e vídeos simultâneos (já: 2 por workspace).
- Retenção: apagar originais grandes após N dias, mantendo a versão reduzida e os cortes, com aviso prévio.
- Medir antes de liberar: registrar bytes importados, minutos transcritos e saída de dados por workspace.
- Teto global de gasto mensal com alerta antes de abrir a funcionalidade para todos.

**Preços (não verificados aqui):** mensalidade do Pro, armazenamento e saída de dados além da franquia, e o preço da transcrição por hora precisam ser confirmados nas páginas oficiais antes da decisão. Nenhum valor foi presumido neste relatório.

**Recomendação.** Executar a fase 1 primeiro: não tem custo e elimina o risco de memória e de tempo. Só depois decidir pelo Pro (fase 2), começando com limite de 500 MB. A fase 3 só se justifica quando houver demanda real por celular ou por vídeos acima de 1 GB.

### Regressão RC3
- tsc 0, eslint 0, build OK, E2E 96 passaram (+4 ignorados).
- 28/28 cenários do RC2 repetidos na homologação final (`dpl_5ZkX7j3yM8uvZty1c8zRuEdrZyL2`), incluindo a exportação real de MP4.
- Drive real e checagens do RC3: **8/9**. A falha é a porcentagem de progresso descrita acima (`docs/evidencias/smart-import-rc3/drive-real.json`).
- Sem migrations e sem custo de IA nesta rodada.

## RC4 — Long Video Engine (infraestrutura para vídeos longos, limite de homologação preservado)

Nada foi contratado, nenhum plano foi alterado e a produção não foi tocada. A migration 49 foi aplicada **somente na homologação** e o deploy também foi feito só lá.

### O que mudou

| Item | Implementação |
|---|---|
| Transferência em partes | A origem é lida por faixas HTTP (`Range`) e enviada ao Storage em partes de 6 MB pelo protocolo TUS (retomável). O servidor nunca guarda o arquivo inteiro: no máximo uma parte de 6 MB por vez. |
| Retomada | Cada parte confirmada no Storage grava o estado: offset, hash SHA‑256 serializado, leitura incremental do MP4 e validador da origem (`ETag`/`Last-Modified`). Depois de uma queda, a importação continua do offset real informado pelo Storage (`HEAD`). |
| Sem depender de uma única execução | Cada execução trabalha até `IMPORT_STEP_BUDGET_MS` (padrão 50 s), libera o lease e encadeia a próxima chamando a própria rota (`action: continue`). Se essa chamada se perder, a importação vira `paused` depois de 2 minutos e a tela retoma sozinha (ou pelo botão **Retomar**). |
| Idempotência | Um lease no banco (`claim_media_import`) garante uma única execução por importação. Uma execução antiga que perdeu o lease não grava mais nada (resposta `lost`). |
| Cancelamento | Interrompe a execução na próxima parte e descarta a mídia ainda em envio. |
| Duplicados | Por link (como antes) e agora também **por conteúdo**: ao fim, o hash real é comparado com as mídias do workspace (`finish_media_import_hash`). |
| Progresso do Drive | A porcentagem só aparece com o tamanho total confirmado pela própria transferência (`Content-Range`). Sem esse tamanho, a barra fica indeterminada e mostra os MB recebidos. O fallback do RC3, que usava o tamanho estimado na prévia, foi removido. |
| Limites configuráveis | `IMPORT_TIER` = `50mb` \| `100mb` \| `500mb` \| `1gb`. O limite efetivo é o menor entre a faixa, o plano (`max_upload_bytes`) e `MEDIA_STORAGE_MAX_BYTES` (padrão 50 MB, igual ao bucket atual). A tela mostra o limite efetivo informado pelo servidor. |
| Origem sem `Range` | Usa o caminho antigo (arquivo inteiro numa execução), limitado ao mesmo teto efetivo. |
| Miniatura | Só é gerada no navegador para arquivos de até 100 MB. Acima disso exigiria baixar o arquivo inteiro e fica para a fase 3. |

**Proteções mantidas:**
- Toda faixa passa por `safeGet`: só HTTPS na porta 443, DNS validado, IP fixo e redirecionamentos revalidados.
- O motor usa a sessão do usuário, sem `service_role`.
- A mídia é criada por `begin_media_upload`, que valida papel, plano e workspace.
- `engine` e `lease_token` não são legíveis pelo cliente, nem por membros do workspace (privilégio por coluna).
- As funções novas não podem ser executadas por `anon`.
- O conteúdo é validado pela leitura incremental do MP4 (estrutura e duração de até 3 h).
- Uma origem alterada no meio da importação gera a falha `source_changed`, sem misturar arquivos.

**Rollback:** `docs/rollback/20261226000049_down.sql`, validado localmente na sequência aplicar → reverter → reaplicar.

### Resultados comprovados

**Testes locais com arquivos sintéticos.** Postgres local com as funções reais. A origem e o servidor TUS são simulados em loopback. O MP4 é gerado sob demanda e tem o `moov` no fim.

| Arquivo | Execuções encadeadas (orçamento de 250 ms) | Duração | RSS base → pico (processo inteiro, com os servidores simulados) | Hash final |
|---|---|---|---|---|
| 100 MB | 5 | 1,2 s | 89 → 169 MB (+80) | igual ao da origem |
| 500 MB | 19 | 5,1 s | 153 → 175 MB (+21) | igual ao da origem |
| 1 GB | 43 | 11,0 s | 155 → 179 MB (+24) | igual ao da origem |

A memória não cresceu com o tamanho do arquivo. Esses números medem o motor sem rede real; a duração em produção depende da origem e do Storage.

**Cenários de falha (locais):** 9/9 testes do motor passaram. Isso inclui:
- queda depois de enviar uma parte e antes de salvar o estado, com o lease preso: uma segunda execução recebe `busy`; depois que o lease expira, a importação retoma do offset real e termina com hash íntegro;
- `paused` seguido de retomada;
- cancelamento durante a transferência;
- ETag alterado (`source_changed`, com o envio TUS apagado);
- duplicado por conteúdo;
- `too_large` antes de transferir;
- origem sem `Range` (`legacy`);
- conteúdo inválido (`invalid_video`).

Testes de banco da migration 49: 4 novos, com o arquivo inteiro em 9/9.

**Homologação** (Drive real, arquivos da própria conta já compartilhados publicamente, workspace beta4): **6/6**. Detalhe em `docs/evidencias/long-video-rc4/homolog-drive-motor.json`.

| Cenário | Resultado |
|---|---|
| 58,7 MB recusado antes de baixar (limite de 50 MB preservado) | PASS |
| 37,8 MB pelo motor em partes | PASS. Servidor: 15 s do pedido à conclusão. Tela: 47 s até o vídeo ficar selecionado, incluindo o processamento depois da importação. |
| Progresso real no Drive | PASS. A tela mostrou `0% (0 MB de 36 MB)` → `33% (12 MB de 36 MB)` → `99% (36 MB de 36 MB)`. A barra começa indeterminada e passa a determinada quando o tamanho é confirmado. **Resolve a falha do RC3.** |
| Cancelamento | PASS, com uma ressalva: o clique aconteceu 3 s depois do início, com a transferência aberta (tamanho já confirmado), mas **antes da primeira parte de 6 MB ser confirmada** (0 bytes). O cancelamento com partes já enviadas está coberto só pelo teste local. |
| 46,1 MB (cópia) importado | PASS, 16 s no servidor |
| O mesmo arquivo por outro link é reconhecido como duplicado por conteúdo | PASS. `duplicate = true`, mesma mídia, envio novo descartado. |

**Regressão:**
- Domínio: 388/388.
- Banco: 330/330.
- Rotas: 40/40.
- Worker: 163 passaram, 5 ignorados.
- `tsc`, `eslint` e build sem erros.
- E2E: 96 passaram, 4 ignorados.
- Smart Import na homologação (cenários do RC2): 28/28.

### Limitações (não comprovado na homologação)

- **Encadeamento real entre execuções** não foi exercitado na homologação: com o limite de 50 MB, cada arquivo coube numa execução de 50 s. Ele foi comprovado só localmente (até 43 execuções).
- **Retomada depois de uma queda real** (`paused` → Retomar) foi comprovada só localmente.
- O encadeamento usa o token de sessão do usuário, que vale cerca de 1 h. Uma importação muito longa depende da tela aberta para renovar a sessão e retomar, ou de um novo pedido do mesmo link.
- Envios TUS incompletos expiram no Storage em cerca de 24 h. Por isso, uma importação pausada há mais de 23 h vira falha.
- O motor foi mais lento que o caminho antigo em arquivos pequenos (37,8 MB: 15 s contra 11 s no RC3), por causa das confirmações a cada parte. É um custo aceitável pela retomada, mas pode ser ajustado.
- **Dropbox** continua pendente até existir um arquivo autorizado para teste real.

### Item 8 — áudio e trechos sem baixar o vídeo inteiro no navegador (estratégia, não implementada)

1. **Índice do MP4 por `Range`:** ler só o `moov`, cujo offset já é conhecido pela leitura incremental do motor, para obter as tabelas `stco`/`stsz`/`stts` das trilhas de áudio e vídeo.
2. **Áudio para transcrição:** com o índice, pedir ao Storage (URL assinada + `Range`) apenas as amostras AAC, em blocos de até cerca de 20 minutos. Cada bloco vira um arquivo `.m4a` de no máximo 24 MB (o limite da rota de transcrição), e as legendas são juntadas com os tempos deslocados. Para 1 h de áudio a 128 kbps (~57 MB), seriam 3 blocos, sem nunca baixar o vídeo.
3. **Cortes:** para cada trecho escolhido, calcular pelo índice a faixa de bytes a partir do keyframe anterior ao início e baixar só essa faixa para o render atual no navegador, que já trabalha por clipe.
4. **Fase 3 (opcional, com custo):** um worker de mídia com ffmpeg no servidor para áudio e render, o que elimina a dependência do navegador. Exige infraestrutura nova e por isso não foi feito sem autorização.

### Estimativa de infraestrutura para ativar 100 MB / 500 MB / 1 GB

| Faixa | O que precisa mudar | Custo |
|---|---|---|
| 100 MB, 500 MB, 1 GB | O limite do bucket `media` passa de 50 MB, o que **exige um plano pago do Supabase** (no Free o limite por arquivo é 50 MB; no Pro/Team vai até 500 GB, segundo a documentação consultada). Depois: `MEDIA_STORAGE_MAX_BYTES`, `IMPORT_TIER` e `max_upload_bytes` dos planos. | Supabase Pro: **valor a confirmar** na página de preços. O armazenamento e a transferência além da cota incluída também são **a confirmar**. |
| Vercel | O código já funciona em execuções curtas (`maxDuration` 300 s, orçamento de 50 s). Não exige mudança de plano para o motor. | O tempo de função cresce com o volume (cerca de 1 GB ≈ 20 execuções de 50 s): **a confirmar** contra a cota do plano atual. |
| Fase 3 (worker de mídia) | Um servidor com ffmpeg | Valor **a confirmar**. Só com autorização. |

**Ativação**, depois de autorizado e com o bucket ampliado:
1. Definir `MEDIA_STORAGE_MAX_BYTES` (bytes) e `IMPORT_TIER`.
2. Ajustar `max_upload_bytes` dos planos.
3. Opcionalmente, ajustar `IMPORT_STEP_BUDGET_MS` (máx. 240000) e `IMPORT_SLICE_BYTES` (padrão 96 MB).

Sem essas variáveis, o comportamento atual é mantido: 50 MB.
