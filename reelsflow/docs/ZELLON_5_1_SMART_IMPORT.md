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
