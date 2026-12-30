# Zellon AI — estado dos testes

Atualizado em 23/12/2026, branch `claude/zellon-estabilizacao`. Só entram aqui testes **executados**, com data e ambiente.
"Simulado" quer dizer: dispositivo, provedor ou mídia sintéticos; nada real foi publicado, cobrado ou gravado de um usuário.

## Asaas Sandbox — Fase 1: renovação, cancelamento, estorno (2026-12-30 04:15–04:50 UTC)

Workspace sintético `32fe4390…`, assinatura `sub_2x5pmrpne6zzfoxl`. Só Sandbox; nenhuma transação real.

| Etapa | Resultado |
|---|---|
| Renovação | `pay_0_u6xev3y6j453yu` (venc. 29/01/2027, ref. 32fe4390) confirmada no Sandbox → webhook `PAYMENT_RECEIVED` processado 1×; `current_period_end` 30/01 → **01/03/2027 02:59:59Z (28/02 23:59 Brasília)**; tela: "Próxima renovação em 28 de fevereiro de 2027" ✅ |
| Duplicidade | 2ª confirmação recusada pelo Asaas ("Cobrança já confirmada"); 6 eventos / 6 tentativas, nenhum repetido; 2 pagamentos distintos ✅ |
| Cancelamento pelo app | "Confirmar cancelamento" → Asaas: assinatura INACTIVE/deleted; webhook `SUBSCRIPTION_DELETED` aplicado; `cancel_at_period_end=true`, plano mantido até 28/02/2027; tela "Cancelamento agendado" ✅. Observação: o pedido não gera linha em `audit_logs` (só o evento de cobrança) |
| Estornos fictícios | Pedidos para as 2 cobranças → **`AWAITING_CRITICAL_ACTION_AUTHORIZATION`**: o Asaas exige autorização de ação crítica pelo titular. Não contornado. ⏳ |
| Volta ao Starter / auditoria após estorno | ⏳ depende da autorização acima |
| Conciliação | Asaas × `billing_payments`: 2/2 RECEIVED nos dois lados; estornos pendentes nos dois ✅ (refazer após estorno) |
| Simulação restaurada | `ASAAS_ABANDON_CANCEL` removida da Vercel criaflow-demo; deploy `dpl_AoPo8iKGVfy9AnnuRidT3CdTqggE` promovido ✅ |
| Guarda `backup_plano_teste.guarda_teste_homolog` | **mantida** (md5 prosrc `d816ffe8…`, inclui 32fe4390 e eb14b02a) até o estorno ser processado; restaurar depois para a versão sem 32fe4390; original `b5408e70…` segue como decisão pendente ⏳ |
| Inventário de teste (sem excluir) | homologação: 17 usuários, 16 workspaces de teste; workspace financeiro com 2 cobranças Sandbox e 7 eventos; Auto Clips `eb14b02a` e V5.1 `5a55fff9` preservados |

**Não declarar a validação financeira concluída**: faltam estorno → Starter → auditoria → conciliação final → guarda.

## Beta controlado V1.0 — auditoria (2026-12-30)

- Somente leitura na homologação; produção não acessada. Decisão **NO-GO** até resolver transcrição esgotada, armazenamento,
  e-mail, contas pessoais e ambiente. Detalhes: `docs/BETA_CONTROLADO_V1.md`.
- Nova chave `NEXT_PUBLIC_BETA_DESKTOP_ONLY` (padrão desligado): `export-queue.spec` passa nos dois modos; monitor
  `scripts/ops/beta-controlado-monitor.sql` compilado na homologação (0 linhas: nenhum convite do beta).

## Rodada 23/12/2026 — mig 53 na homologação, Stripe teste, mig 54, S3 real (fonte atual)
| Conjunto | Onde | Resultado | Tipo |
|---|---|---|---|
| Mig 53 aplicada 1× + contagens, RLS (81 políticas, 0 tabelas sem RLS), isolamento, grants, advisors | homologação | idênticos; isolamento 42501 onde esperado | real |
| Deploys `dpl_H8Ved…` e `dpl_Fbc7…` + fumaça (5 rotas) | homologação | 200 | real |
| Fluxos da beta (`beta-fluxos.cjs`): Biblioteca, Auto Clips, Tela Dividida, Studio, Plano | homologação | **10/10** | real (somente leitura) |
| Stripe: páginas de checkout mensal/anual em BRL só cartão | local + Stripe teste | ok | real (teste) |
| Stripe: envio do checkout hospedado | local | **não concluído** (proteção antirrobô da Stripe); exige teste manual | — |
| Stripe: ativação, 10 reenvios duplicados, cancelamento/reativação, portal, cancelamento imediato, renovação (test clock), inadimplência, boleto | local + eventos reais da Stripe teste | ok (assinaturas criadas **via API**, não pelo checkout) | real (teste) |
| Banco (1–54) | PG16 efêmero | **364/364** | automatizado |
| Rotas · Worker · Conectores | local | 43/43 · 167 (+9 ignorados) · 79/79 | automatizado |
| S3 contra servidor real (privado, assinatura adulterada, Range 206, multipart retomável, abort, isolamento) | Storage local via S3 | 4/4 | real (local) |
| Worker com `STORAGE_DRIVER=s3` processando upload | local | ready + miniatura | real (local) |
| Contorno pelo navegador (assinar vídeo sem reserva) | local com mig 54 | recusado; miniatura ok; após reserva ok | real (local) |
| Mensagem com limite atingido (cotas ligadas, limite 1 KB) | local | "Limite mensal de tráfego…", sem vídeo | real (local) |
| Fluxos completos + edição em massa + exportação MP4 | local com mig 54 | ok (Auto Clips só na homologação: sem transcrição local) | real (local) |
| Reversão m54 (rollback → reaplicação idêntica, mídia intacta) | local, transação desfeita | ok | real (local) |

## Rodada 22/12/2026 (madrugada) — mig 52 na homologação, egress, S3, beta (fonte atual)
| Conjunto | Onde | Resultado | Tipo |
|---|---|---|---|
| Mig 52 aplicada + conferência de dados/RLS/advisor | homologação | contagens idênticas; 48 registros; só INFO esperado | real |
| Deploy da versão atual (`dpl_5iKMwyiNSy93WuPPohpTJzwt7HVK`) + fumaça (/, /login, /signup, /privacy, /?lang=en) | homologação | 5 × 200 | real |
| Feedback pelo menu + captura de erro (conta demo) | homologação | ambos gravados | real |
| Checkout no banco: mensal R$ 99,90 e anual R$ 899,10 (BRL, mercado br), moeda errada recusada, flag experimental, métricas | homologação, transação revertida | ok; nada persistido (preços 0, pro v3 rascunho) | real (revertido) |
| Suíte do banco + `egress.test.ts` (7) | Postgres efêmero local | **360/360**; rotas 43/43; worker 163 ok / 5 pulados | real (banco) |
| Adaptador S3 (vetores oficiais AWS SigV4 + servidor simulado) | local | 4/4 | real (cripto) / simulado (rede) |
| Convite ligado: sem convite recusado; com convite → onboarding pt-BR → workspace; prévia contabiliza egress; consumo mostra tráfego | local (mig 53) | todos ok, 0 erros de página | real (local) |
| Consultas operacionais da beta (`BETA_BRASIL.md`) | local, transação revertida | sem erro | real |
| Checkout Stripe real em teste, webhooks reais, portal, cartão/boleto | — | **bloqueado**: homologação sem chaves Stripe | não executado |

## Rodada 22/12/2026 (noite) — Brazil first + beta fechada
| Conjunto | Onde | Resultado | Tipo |
|---|---|---|---|
| Suíte do banco completa (inclui `markets-beta.test.ts`, 11 testes da mig 52) | Postgres efêmero local (= CI) | **353/353**; rotas 43/43; worker 163 ok / 5 pulados | real (banco) |
| Beta no app: feedback pelo menu, captura de erro, cadastro sem convite recusado com mensagem | local (`invite_only` ligado só durante o teste) | os 3 ok; nenhum usuário criado; erro salvo só com o caminho | real (app local) |
| E2E app, build com flag V5 | local | **130 ok, 12 pulados, 0 falhas** | simulado (Auth falso) |
| Modelo de custos | `scripts/finance/cost_model.py` | reproduzível; parâmetros externos não confirmados | simulação |
| Mig 52 na homologação | — | **não aplicada** (aguarda autorização) | não executado |

## Rodada 22/12/2026 — sprint turbo
| Conjunto | Onde | Resultado | Tipo |
|---|---|---|---|
| Senha da conta demo | homologação | redefinida (conta `.test`, só homologação); arquivo local 600, nunca exibida | — |
| Verificação dos editores v2 (63) | homologação `dpl_6koxBLV…` | **63/63** | real |
| Verificação dos editores **v4 (66)** = 63 + disponibilidade da transcrição salva + reutilização sem chamar a API + aba Legendas da Tela Dividida | homologação `dpl_E8Xge…` | **66/66** | real |
| Verificação v3 (65) com dados sintéticos de Tela Dividida | local | **65/65** (miniaturas da Tela Dividida agora cobertas) | real (app local) |
| Fluxos completos (`evidencias/homologacao/fluxos-completos.cjs`): upload com nome especial → worker; Biblioteca/busca; Studio dividir, 2×, quadro-chave, transição, 3ª trilha; exportação 720p aprovada pelo worker ("Pronto para agendar"); Auto Clips com transcrição salva; calendário | homologação `dpl_E8Xge…` | **10/10 + busca 1/1** (exportação MP4 5,013 s = 2 s a 2× + 4 s, correto); sem erro de JS | real |
| Edição em massa (`evidencias/homologacao/edicao-em-massa.cjs`) | local (3 vídeos) e homologação (2 vídeos) | rascunhos criados; legendas só onde havia transcrição salva; formato 1:1 e 1,5× conferidos no Studio; sem erro de JS | real |
| Domínio (vitest) | local | **413/413** (inclui legendas da Tela Dividida 5 e edição em massa 3) | unitário |
| Editorial (render no navegador) | local, build de produção | **88 ok, 6 pulados, 0 falhas** (inclui legendas gravadas na Tela Dividida, nível de pixel) | simulado (mídia sintética) |
| Exportação longa (`STUDIO_LONG=1`, 6 casos) | local | **6/6**: sincronia ≤ 16 ms, SSIM ≥ 0,9895, duração e cortes exatos, todos ≤ 50 MB exceto 3 min 1080 alta (86 MB, já conhecido) | simulado |
| RSS pico isolado (nenhum outro Chromium aberto) após a otimização | local | 3 min 1080 alta **1365 MB** · 3 min 1080 média **1335 MB** · 3 min 720 média **1253 MB** (base histórica 1256–1481 MB). Uma rodada com Chromium de outros scripts em paralelo marcou 2,1–2,4 GB: **descartada**, a métrica soma todos os processos Chromium da máquina | medição |
| Memória da exportação, 3 min 1080 alta, isolado | local | antes: RSS pico 1434 MB, heap 319 MB · depois: **1383 MB (−3,6%), heap 284 MB (−11%)**, qualidade/sincronia iguais | medição |
| E2E app, build com flag V5 (após todas as entregas) | local | **130 ok, 12 pulados, 0 falhas** (sem a flag não repetido: nenhuma entrega depende dela) | simulado (Auth falso) |
| tsc + eslint dos arquivos alterados | local | limpos | estático |

**Dados de teste criados na homologação (workspace de exemplo, mantidos):** 1 upload "QA ação…", 1 cópia de projeto do Studio,
~8 exportações "Cópia de Vídeo sem título (n)" (~1,3 MB cada), 2 rascunhos "(em massa)". Workspace perto do teto de 200 MB.

## Rodada 22/12/2026 (homologação + organização dos testes) — anterior
Legenda: **real** = executado contra o sistema verdadeiro · **simulado** = dependência substituída de propósito ·
**bloqueado** = não executado por falta de acesso/dado · **não executado** = fora do escopo desta rodada.

| Conjunto | Onde | Resultado | Tipo |
|---|---|---|---|
| Migration 46 | Supabase homologação | aplicada 1×; schema, RLS (70 políticas, 0 tabelas sem RLS) e contagens iguais a antes; cotas comerciais desligadas | real |
| Smoke pós-deploy (`/`, `/login`, `/signup`, `/privacy`, landing `en`, `/w` → login) | homologação `dpl_6koxBLV…` | 200/200/200/200/200/307 | real |
| E2E `landing-v5` + `public` + `i18n` | homologação | 102 ok, 8 pulados (home anterior), **2 falhas esperadas**: "login com Auth indisponível" só vale no build local com Auth apontando para `127.0.0.1:9` | real (as 2: simulação não aplicável) |
| E2E app, build **com** flag V5 | local | **130 ok, 12 pulados, 0 falhas** (antes: 128 ok + 8 falhas esperadas) | simulado (Auth falso) |
| E2E app, build **sem** flag | local | **112 ok, 30 pulados, 0 falhas** | simulado (Auth falso) |
| Verificação dos editores v2 (63 itens) | local | **62/63**; a falha (miniaturas da Tela Dividida) é falta de dado local: nenhum projeto split com 2 fontes | real (app local) / 1 bloqueado por dado |
| Verificação dos editores v2 | homologação | **bloqueado**: senha da conta demo indisponível neste container | bloqueado |
| Validação funcional ETAPA 3 (Studio, Auto Clips, legendas, exportação etc.) na homologação | — | **bloqueado** pelo mesmo motivo | bloqueado |
| Microfone real | — | sem dispositivo | não executado |

**Organização Landing V5 × home anterior (sem perder cobertura):** os 4 testes da home anterior (`public.spec`: proposta/CTAs e
tema; `i18n.spec`: português padrão e troca de idioma) agora pulam **só** no build com `ZELLON_LANDING_V5=1` e rodam no build
sem a flag. O único caso sem equivalente na V5 ("português padrão sem detecção pelo navegador") foi **adicionado** ao
`landing-v5.spec`. Total de testes idêntico nas duas configurações (142).

**Reconciliação 63 × 61 (verificação dos editores):**
- A cópia versionada (61, commit `2be6414`) tinha 1 item **desatualizado**: "clips: exatamente um vídeo selecionado na prévia"
  exige pré-seleção, removida de propósito na 5.4 P3. → substituído por "clips: nenhum vídeo pré-selecionado ao abrir"; a
  exigência de `data-media-id` foi mantida no item "só o vídeo escolhido aparece selecionado" (cobertura preservada).
- A versão de 63 usada na homologação em 19/12 (`ux/eds/check.cjs`) **se perdeu** com aquele container. Do histórico só é
  recuperável que o item "prévia ampla" tinha a variante "ou largura ≥ 700 se 16:9"; **os outros 2 itens extras não são
  identificáveis** — não foram reconstituídos por suposição.
- **v2 versionada (63)** = 61 (1 atualizado) + 2 novos para mudanças posteriores: "início: métricas e Desempenho antes dos
  alertas e dos próximos 7 dias" e "studio: Zonas seguras na linha dos controles da prévia". Credencial agora vem de
  `SENHA_FILE`/`DEMO_EMAIL` (nada no código); seleção de vídeo ignora itens ainda "Analisando…" (desabilitados).

## Rodada 21/12/2026 (container novo, ambiente local descartável)

| Suíte | Comando | Resultado | Observação |
|---|---|---|---|
| Typecheck (web) | `pnpm exec tsc --noEmit` (apps/web) | OK | |
| Lint (5 pacotes) | `pnpm lint` | OK | connectors, domain, worker, supabase/tests, web |
| Build | `next build` com e sem `ZELLON_LANDING_V5=1` | OK / OK | Supabase fictício (`127.0.0.1:9`) |
| Domínio | `vitest run` (packages/domain) | **405/405** | |
| Banco: RLS, isolamento entre clientes, regras | `pnpm test:db` | **342/342** | Postgres efêmero; migrations 1→51 em ordem |
| Banco na ordem da homologação (46 por último) | `test-db.sh` com a 46 depois da 51 | **342/342** | Ver `HISTORICO_MIGRATIONS.md` |
| Rotas (provedores simulados) | idem | **43/43** | |
| Worker (integração) | idem | **163 ok, 5 pulados** | |
| E2E app, build **sem** a flag V5 | `playwright test` | **112 ok, 28 pulados** | Pulados = testes da Landing V5 (exigem a flag) |
| E2E app, build **com** a flag V5 | `ZELLON_LANDING_V5=1 playwright test` | **128 ok, 4 pulados, 8 falhas esperadas** | As 8 são `public.spec`/`i18n.spec` da home antiga (fallback), substituída pela V5 quando a flag está ligada. Landing V5 sem falhas |
| Editores (render real no Chromium) | `playwright test -c playwright.editorial.config.ts` | **86 ok, 6 pulados** | Inclui RC3 (velocidade, quadro-chave, transições, 3 trilhas, MP4 real) e microfone **simulado** |
| Botão "cabe em 50 MB" (novo) | `studio-workspace.spec.ts` | **ok** | Bloqueia, sugere 1080 média, aplica com um clique, estimativa ≤ 50 MB |
| Exportações longas + memória | `STUDIO_LONG=1 … studio-long` | **6/6** | Tabela abaixo |
| Verificação dos editores (script de navegação) | `docs/evidencias/editores-ux/verificacao-editores.cjs` contra o app local | **59/61** | 2 falhas não são regressão: Tela Dividida de exemplo sem vídeos escolhidos (ambiente) e check antigo que exige Auto Clips com vídeo pré-escolhido (comportamento removido de propósito na 5.4 P3) |
| Upload com espaços, acentos e especiais | Biblioteca, app local | **ok** | `Vídeo de ação — teste.mp4`, `a&b #1 (çã) [x] 50% ü.mp4`: nome preservado, caminho seguro `…/original.mp4` |
| Reuso de transcrição salva (Auto Clips) | app local, transcrição semeada no banco local | **ok** | "Pronto: transcrição salva, 2 trechos."; sem transcrição → mensagem clara |

### Exportação longa (Chromium headless, desktop; mídia sintética com quadro branco + bipe a cada 10 s)
| Caso | Tamanho | Cabe em 50 MB | Pico RSS Chromium | Heap JS | Sincronia A/V máx. | SSIM | Cortes |
|---|---|---|---|---|---|---|---|
| 30 s 1080 alta | 14,4 MB | sim | 1339 MB | 244 MB | 11 ms | 0,99 | exatos |
| 1 min 1080 alta | 28,8 MB | sim | 1383 MB | 315 MB | 16 ms | 0,99 | exatos |
| 3 min 1080 alta | 86,8 MB | **não** (bloqueado antes) | 1445 MB | 332 MB | 16 ms | 0,99 | exatos |
| 3 min 1080 média | 55,6 MB | **não** | 1481 MB | 322 MB | 16 ms | 0,99 | exatos |
| 3 min 720 média | 27,4 MB | sim | 1299 MB | 208 MB | 16 ms | 0,99 | exatos |
| 1 min 720 alta | 14,0 MB | sim | 1256 MB | 163 MB | 16 ms | 0,99 | exatos |

Memória: pico de 1,26–1,48 GB no Chromium desktop. Celulares modestos continuam sendo risco (não medido em aparelho real).

## Achados desta rodada
- **Falso alarme corrigido no diagnóstico:** o "upload com nome acentuado não entra na fila" visto na homologação em 19/12
  era do Playwright (`setInputFiles` por caminho descarta nomes não-ASCII neste ambiente), não do app. Testes de upload
  devem passar o arquivo como `{ name, mimeType, buffer }`.
- A suíte editorial lê o CSS de `.next/static`: **rodar `next build` antes**, senão ~20 testes de layout falham por falta
  de CSS (não é regressão).
- O login local tem limite de tentativas; scripts que fazem muitos logins seguidos recebem "Muitas tentativas" (correto).

## Não executado (e por quê)
| Item | Motivo | Como validar |
|---|---|---|
| Verificação dos editores **na homologação** (63 itens) | Senha da conta demo ficou no container anterior; redefinir não está autorizado | Senha num arquivo do scratchpad, ou validação manual |
| Microfone **real** | Sem dispositivo no container | Procedimento manual abaixo |
| Publicação real (Meta/TikTok/YouTube via Zernio) | Contas e permissões de terceiros | Depende de aprovação dos provedores |
| Stripe ao vivo | Proibido (só modo teste) | — |
| Dropbox real | Falta arquivo autorizado | — |
| Memória em celular real | Sem aparelho | Manual |

## Gravação de áudio — procedimento manual (microfone real)
1. Chrome ou Edge atualizado, com microfone físico; abrir um projeto no Studio → aba **Áudio** → **Gravar microfone**.
2. Na 1ª vez, o navegador pede permissão: **Permitir**. Falar 5–10 s com uma contagem ("um, dois, três…").
3. **Parar gravação** → deve aparecer o player "Ouvir narração gravada"; ouvir e conferir que a voz está nítida e completa.
4. **Descartar** → o botão "Gravar microfone" volta. Gravar de novo e manter a narração.
5. Negar a permissão (cadeado da barra de endereço → Microfone → Bloquear) e tentar gravar: deve aparecer mensagem de
   permissão negada, sem travar o editor (comportamento esperado, **ainda não verificado**: os testes automáticos só
   cobrem a permissão concedida).
6. Exportar 15–30 s com a narração: no MP4, a voz deve sair em sincronia com a contagem e com o volume ajustado.
7. Registrar navegador, sistema, microfone e resultado neste arquivo.


## Rodada 24/12/2026 — Asaas (local + Sandbox real)
| Suíte | Resultado |
|---|---|
| Banco (vitest, PG real; inclui `billing-asaas` 9 novos) | 373/373 |
| Rotas | 43/43 |
| Worker | 167 + 9 ignorados |
| Typecheck + lint (web) | limpos |
| E2E local × Asaas Sandbox (`asaas-sandbox-e2e.cjs`) | 23/23 |
| Reversão mig 55 (ida e volta, `pg_dump -s`) | esquema idêntico |
Não validado ainda: entrega real do webhook pelo Asaas (precisa da homologação publicada); cartão digitado na página do
Asaas (manual); atraso real no Sandbox (coberto com relógio controlado).


## Rodada 26/12/2026 — homologação publicada (`dpl_2Ek9…`)
| Verificação | Resultado |
|---|---|
| beta-fluxos (biblioteca/reprodução com mig 54, Auto Clips, Tela Dividida, Studio Pro, plano) | 10/10 |
| fluxos-completos (upload, busca, Studio Pro: dividir/2×/quadro-chave/transição/3ª trilha, exportação MP4 + verificação, Auto Clips, calendário) | aprovados (em 3 rodadas; 2 falhas eram do roteiro, corrigidas — ver abaixo) |
| Landing V5 na rota `/` | servida, sem erro JS |
| Webhook Asaas: sem token / token errado / token correto | 401 / 401 / 503 (sem chaves no Vercel) |
| Banco/rotas/worker (local, commit 934862a) + CI | 373/373 · 43/43 · 167+9 · verde |
Falhas do roteiro (não do app): (1) duplicava o projeto mais recente, que estava vazio desde 22/12 → rodado sobre a cópia
QA com 2 clipes; (2) Auto Clips procurava o vídeo só na 1ª página (a lista pagina em 12) → passou a usar a busca.

## Rodada 26/12/2026 (2) — homologação `dpl_DficjuLCBnrkTCoEyrjzN2CauXTk` (R2 preparado, não ligado)
| Verificação | Resultado |
|---|---|
| Banco · rotas · worker (local) | 373/373 · 46/46 (+3 do driver de armazenamento) · 167 + 10 pulados |
| Pacote `@reelsflow/s3` contra servidor S3 real local | 5/5 |
| Typecheck/lint de todos os pacotes | limpos |
| beta-fluxos (homologação) | 10/10 (roteiro corrigido: Auto Clips usa a busca da lista paginada) |
| fluxos-completos (homologação: Studio Pro, exportação MP4, Auto Clips, calendário) | 11/11 |
| Landing V5 | 200, 10 seções, sem erro JS |
| Webhook Asaas sem token / token errado | 401 / 401 |
| Asaas com webhook real (Pix, boleto, cartão, renovação, inadimplência, cancelamento, estorno, conciliação) | **não executado**: `ASAAS_API_KEY` e `SUPABASE_SERVICE_ROLE_KEY` ausentes no Vercel |


## Rodada 26/12/2026 (3) — R2 + Pro V3 (`dpl_Fev45Haa7qvszkVsxDDLttPGA6Pn`)
| Verificação | Resultado |
|---|---|
| Banco (inclui mig 56 e Pro V3) · rotas · worker | 384/384 · 56/56 · 177 + 5 pulados |
| S3 real local: tamanho assinado, multipart, retomada, migração/reversão | aprovados (ver ARMAZENAMENTO_EGRESS) |
| Carga S3 local | 5.000 assinaturas 164 ms · 12×12 MiB multipart 71,6 MiB/s · Biblioteca em migração p95 364 ms |
| Typecheck · lint · build · testes de pacotes | limpos · 413 + 79 |
| Homologação: beta-fluxos · fluxos completos · Landing V5 | 10/10 · 11/11 · 200, sem erro JS |
| Homologação: rota S3 desligada | 404 (driver Supabase) |
| Pro V3 30 GB no workspace de teste | limite efetivo 30 GB; versões pro 1 ativa / 2 e 3 rascunho |
| Asaas com webhook real | **não executado** — chaves ausentes no Vercel |


## Rodada 26/12/2026 (4) — mig 56 na homologação + worker v9
| Verificação | Resultado |
|---|---|
| Integridade pós-56 (homologação) | 0 tabelas alteradas · 83/83 políticas iguais · RLS em todas as tabelas públicas |
| Rollback da 56 ensaiado na homologação (transação abortada) | objetos removidos; complete/cancel/teto global idênticos ao backup |
| Banco na homologação (transação desfeita): 19 checagens | isolamento entre workspaces, `..`, recibo só pelo servidor, estado só pelo servidor, coluna sem update pelo cliente, conclusão sem objeto (P0002), com recibo (uploaded), tamanho errado (failed + limpeza), cancelamento (limpeza), outro usuário negado, `s3` recusado com cópia falha, transições inválidas recusadas |
| Worker `worker-tick` v9 (homologação) | tick a cada minuto sem erro; envio real → `probe` concluído → mídia pronta com miniatura |
| Pacote do worker no Deno (local) | carrega e roda com e sem S3; remove objeto no S3 local por requisição assinada |
| Corrida na migração (novo teste) | escrita atrasada pega na 2ª passada; envio pendente adia o estado final |
| Local: banco · rotas · worker | 384 · 56 · 178 + 5 pulados; typecheck e lint limpos |
| Homologação: beta-fluxos · fluxos completos · Landing V5 | 10/10 · 11/11 · 200 sem erro JS |


## Rodada 26/12/2026 (5) — mig 57 (local)
| Verificação | Resultado |
|---|---|
| Limite global (banco): 600/min por usuário, espera informada, outro usuário livre, anônimo negado, só hashes | aprovado |
| Contagem simultânea (20 em paralelo = 20) | aprovado |
| Função nova em `public` sem execução para anon/authenticated | aprovado (banco de teste e Supabase local) |
| Rota: 429 com `Retry-After`, banco indisponível → 503, sem a mig 57 → contador local | aprovado |
| Mig 57 ida e volta no Supabase local | esquema idêntico |
| Regressão local: banco · rotas · worker; typecheck; lint | 387 · 56 · 178 + 5 pulados; limpos |


## Rodada 26/12/2026 (6) — mig 57 na homologação (`dpl_BZX6Lg82FXVhX2ucWCUpmoor4Q44`)
| Verificação | Resultado |
|---|---|
| Limite (homologação, transação desfeita): 601ª chamada no minuto recusada com espera; outro usuário livre; tabela ilegível pelo cliente; anônimo negado; sem id em claro | aprovado |
| Concorrência (homologação): 8 conexões × 25 chamadas | 200 contadas nas duas janelas (exato); linhas de teste removidas |
| Custo por verificação | 0,22 ms |
| Permissões: funções existentes · função nova em `public` | 0 alteradas · fechada para anon/authenticated |
| Rota de envio na homologação | 404 (driver Supabase, R2 desligado) · 403 de outra origem; 429/503 cobertos nos testes de rota |
| beta-fluxos · Landing V5 | 10/10 · 200 sem erro JS |
| fluxos completos | 9/10 — **exportação recusada pelo teto de armazenamento beta do workspace `estudio-aurora` (199,4 de 200 MB)**, acumulado pelas regressões; proteção funcionando, não relacionado à 57 |


## Rodada 26/12/2026 (7) — RC Brasil (`dpl_CXAcjCLspsWyrkeQtk2kDKsWhg1w`, 54 migrations)
| Verificação | Resultado |
|---|---|
| Banco local completo · rotas · worker | 389/389 · 56/56 · 178/178 (+5 pulados: S3/R2 real) |
| Mig 58 na homologação: 121ª chamada no minuto recusada; janela de 1 h (teste local); permissões preservadas | aprovado |
| URL assinada de envio: PUT 300 s, partes 900 s | testes de rota |
| Exportação MP4 (workspace exclusivo `zellon-regressao-b95fd1`) | 720×1280, 3 s, 9 s de render; verificação automática aprovada |
| fluxos completos · beta-fluxos · Landing V5 | 11/11 · 10/10 · 200 sem erro JS |
| Comercial (`comercial.cjs`): login, seletor de workspaces, plano/limites, conta (senha, exclusão), suporte no menu, termos, privacidade, área logada protegida, página de recuperação | 12/12 |
| Cadastro na homologação | **bug corrigido**: falha de SMTP mostrava erro genérico; agora "envio de e-mails indisponível". Nenhum usuário criado. Entrega de e-mail **bloqueada** (sem SMTP próprio) |
| Asaas com webhook real | **não executado** — `ASAAS_API_KEY` e `SUPABASE_SERVICE_ROLE_KEY` ausentes no Vercel (local × Sandbox real: 23/23 em 24/12) |
| Limpeza `estudio-aurora` | 12 exportações de regressão na lixeira (restauráveis 30 dias; backup `backup_limpeza_testes`); 2 ainda usadas por projetos mantidas; 199,4 → 180,9 MB |
| Cotas individuais (homologação, transação desfeita, `enforce_plan_quotas` ligado só no teste) | Pro V3: 301º crédito de IA e 301º minuto recusados; Starter sem chave segue só com os tetos globais |
| CI do commit 4114ef5 | verde |


## Rodada 26/12/2026 (8) — convite, cotas mensais (`dpl_GvD9mtrhSYJf9yE6gbjHPaCcLLxF`, 55 migrations)
| Verificação | Resultado |
|---|---|
| Banco local completo · rotas · worker | 393/393 (+4 da mig 59) · 56/56 · 178/178 |
| Convite (homologação, transação desfeita): sem convite, convite de outro e-mail, expirado, revogado | bloqueados; convidado e convite de equipe pendente entram; convite marcado como aceito |
| Lista de convites e checagem pelo navegador (anon/authenticated, API REST) | 42501 |
| Cadastro direto na API do Auth sem convite | recusado ("Database error saving new user"), nenhum e-mail enviado |
| Cadastro pela tela sem convite | mensagem "beta fechada: o cadastro é só por convite" |
| Teto mensal IA: 30 pedidos simultâneos, teto para 10 | exatamente 10 aceitos; demais `global_monthly_limit` |
| Teto mensal transcrição; sem chave do servidor | recusa antes da lógica interna; sem chave continua 42501 |
| Script comercial sem portão `ai_budget_approved` | recusado; com portão (local) aplica 100 clientes; script da beta reverte tudo |
| Regressão com convite e cotas ligados: fluxos completos · beta-fluxos · comercial · Landing V5 | 11/11 · 10/10 · 12/12 · 200 sem erro JS |

## 26/12/2026 — correção: legenda em idioma errado (`dpl_GpaXe4GeS6XLKfuwdEBo2nGbwrsp`)
Causa: áudio em coreano; com `language=pt` o Whisper devolveu coreano e o resultado foi gravado como cache "pt".
Correção: transcrição cuja escrita não é latina (pt/en/es) é recusada (`language_mismatch`, 422) com mensagem explicando
que a legenda automática transcreve a fala original e não traduz; não grava cache nem legenda; cache antigo errado não é
servido. 1 cache errado removido da homologação (backup `backup_transcricoes`). Teste real na homologação: 422 "parece
estar em coreano". Domínio 417/417 (+4), transcrição 19/19, rotas 56/56, beta-fluxos 10/10.


## Rodada 26/12/2026 (9) — RC final (`dpl_BZxZ65TCLBXN7RnCLpfTe7BddTUb`)
| Verificação | Resultado |
|---|---|
| Banco local · rotas · worker | 397/397 (+4 textos jurídicos) · 56/56 · 178/178 |
| Suspensão do anual: local ida e volta; homologação aplicada | idêntico; anual BR inativo, mensal e internacional intactos |
| Simulação com Pro V3 ativo (transação desfeita) | mensal R$ 99,90 vendável; anual não vendável; V3 segue rascunho |
| Regressão: comercial · beta-fluxos · Landing V5 | 12/12 · 10/10 · 11/11 |
| `/terms` e `/privacy` publicados | textos novos no ar, com aviso de revisão jurídica |

## Rodada 26/12/2026 (10) — verificação de credenciais para a validação comercial
| Item | Evidência | Situação |
|---|---|---|
| Vercel `ASAAS_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `BILLING_RECONCILE_TOKEN` | API de variáveis do projeto | ausentes (só `ASAAS_WEBHOOK_TOKEN`) |
| Webhook no Asaas Sandbox | `GET /v3/webhooks` | nenhum cadastrado; conta Sandbox aprovada |
| SMTP do Supabase | log do Auth | Resend configurado, **domínio não verificado**: envio a terceiros recusado (550 "only send testing emails to your own email address"); envio ao e-mail do dono aceito (200) |
| URL Configuration do Auth | log do Auth (`referer` = `http://localhost:3000`) | Site URL/Redirect URLs não configuradas: links de e-mail tendem a apontar para localhost (inferência; confirmar no e-mail recebido) |
Validação comercial ponta a ponta na homologação **não executada**: depende dos itens acima. Pro V3 não ativado.


## Rodada 27/12/2026 (11) — tradução automática de legendas (`dpl_6jrZHCyRkttYV5QW32Mi8yC3pQEV`, 56 migrations)
| Verificação | Resultado |
|---|---|
| Banco local · rotas · worker · domínio | 399/399 · 62/62 (+6 tradução) · 178/178 · 422/422 (+5) |
| Vídeo real em coreano (homologação, API): "auto" → detectado `ko`, 33 trechos; tradução pt | 33/33 linhas, tempos idênticos, US$ 0,00036 |
| Repetição | transcrição e tradução do cache, sem custo; idioma detectado preservado |
| Pedido "português" sem detecção | 422 com orientação para usar detecção + idioma das legendas |
| Interface (projeto temporário, removido ao final) | campos separados; "Traduzindo do coreano para o português…"; 33 legendas pt salvas; sem erro JS |
| Segurança e custo da rota (simulado) | sem sessão/origem/entrada inválida/fora do workspace/leitor → recusado sem gasto; teto mensal esgotado → 429 antes do provedor; resposta incompleta/ inválida/ erro → nada aplicado |
| Regressão: fluxos completos · beta-fluxos · comercial · Landing V5 | 11/11 · 10/10 · 12/12 · 200 sem erro JS |
| Custo total do teste | transcrição 60 s (284/600 s no mês); IA US$ 0,0007 (US$ 0,054 de US$ 5 no mês); orçamento inalterado |

## Rodada 27/12/2026 (12) — Missão final V1.0 (`dpl_8A7Aftm2h4EXcPwY9ppnoP3qW9du`, 57 migrations; rollback `dpl_GoVACJdjx2xsBjeK9HL6pBGPJVKe`)
| Verificação | Resultado |
|---|---|
| Banco (local, suíte completa) | 403/403 (inclui 4 novos de monitoramento) |
| Rotas | 65/65 (inclui 3 novos de autenticação da conciliação: GET agendador + POST manual) |
| Worker | 178/178 (5 pulados, como antes) |
| Domínio | 422/422 · tsc sem erros |
| Mig 61 na homologação | aplicada; agendamento `*/15`; execução real: 0 alertas abertos; permissão só do dono; rollback ensaiado |
| Agendador Vercel | cron `/api/billing/reconcile` `23 9 * * *` registrado no deploy; GET/POST sem token 401; token errado 401 |
| Segredos | `CRON_SECRET` e `BILLING_RECONCILE_TOKEN` criados (aleatórios, *sensitive*, valor nunca exibido) |
| Central de ajuda (homologação, navegador) | 8/8: menu, 13 respostas, links internos 200, botão de suporte, sem erro JS |
| Regressão homologação | beta-fluxos 10/10 · comercial 12/12 · fluxos completos 11/11 · landing 200 sem erro |
| Advisors Supabase (segurança) | sem achado novo crítico: 19 INFO (RLS sem política = tabelas só do servidor, intencional); funções security definer expostas = RPCs do app com checagem interna (cobertas pelos testes de isolamento); proteção de senha vazada exige plano Pro |
| **Não executado (bloqueio externo)** | Asaas Sandbox ponta a ponta (sem `ASAAS_API_KEY`/`SUPABASE_SERVICE_ROLE_KEY` na Vercel e sem webhook); e-mail a terceiros (domínio Resend não verificado); links de e-mail (Site URL do Supabase = localhost) |

## Rodada 27/12/2026 (13) — Final release: verificação de bloqueios e limpeza
| Item | Resultado |
|---|---|
| Credenciais | Vercel homologação ainda sem `ASAAS_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY` e variáveis R2; Asaas Sandbox com 0 webhooks → pagamentos e R2 **não testados** |
| Limpeza | workspace de regressão `zellon-regressao-b95fd1`: 5 exportações MP4 antigas ("Regressão — base", geradas por `fluxos-completos`, sem nenhuma referência em projetos/publicações/campanhas) movidas à lixeira por `delete_media` (purga só em 30 dias; restaurável). Backup `backup_limpeza_testes.media_assets_r13`. Mantidos: vídeo de origem e a exportação atual do projeto. No `estudio-aurora`, 3 projetos vazios e 1 cópia **não** removidos (origem não comprovada) |
| Workspace de regressão | fluxos que gravam dados usam só `zellon-regressao-b95fd1`; `beta-fluxos` no `estudio-aurora` é somente leitura (0 mídias novas criadas) |
| Exportação MP4 | validada na rodada 12 (fluxos completos 11/11: exportação + verificação do arquivo) |
| Anual R$ 899,10 | segue suspenso (decisão do proprietário); validar no Sandbox exige reativação temporária com `anual_reativar.sql` na homologação, depois `anual_suspender.sql` |

## Rodada 27/12/2026 (14) — local + branch (sem credenciais, sem alterar homologação)
| Item | Resultado |
|---|---|
| Rotas HTTP do Asaas (checkout, webhook, cancelamento, conciliação) contra Asaas **simulado** | 6/6 novos (`route/asaas-routes.int.ts`); rotas 71/71; banco Asaas 9/9 |
| Achado durante o teste | nenhum defeito do app: falha inicial era colisão de ids do simulador com a suíte anterior (corrigido no teste) |
| Pré-checagem somente leitura | `scripts/release/preflight-homolog.sh`: FALTA `ASAAS_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, webhook Asaas; OK demais variáveis, conta Sandbox APPROVED, rotas protegidas 401, páginas públicas 200; Site URL e Resend só no painel |
| Plano da validação real | `docs/release/PLANO_HOMOLOGACAO_FINAL.md` |

## Rodada 27/12/2026 (15) — preparação assistida (Vercel ainda não configurada)
| Item | Evidência |
|---|---|
| Formato da chave privada Supabase | `sb_secret_…` e JWT legado funcionam com `@supabase/supabase-js` 2.119.0 (Auth admin, RPC `billing_*`, tabelas internas) — teste local com as chaves do Supabase local |
| `ASAAS_WEBHOOK_TOKEN` | tipo *Sensitive* na Vercel (ilegível) → precisa ser substituído pelo proprietário para poder ser repetido no Asaas |
| Pré-checagem (somente leitura) | FALTA `ASAAS_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, webhook Asaas; OK demais variáveis, conta Sandbox APPROVED, rotas protegidas 401 |
| Plano anual / mensal | anual suspenso (`active=false`), mensal R$ 99,90 ativo — sem alteração |

## Rodada 27/12/2026 (16) — A1 parcial com plano de teste reversível (homologação + Asaas Sandbox)

Execução `r20261227024335376`, workspace de regressão `e9fa33fd…`, registro em `backup_plano_teste` (preservado).

- Destinos conferidos antes de escrever: Supabase `criaflow-demo` (`oejdfucnvrsusdbjkfmm`, o mesmo do `NEXT_PUBLIC_SUPABASE_URL` da Vercel),
  projeto Vercel `criaflow-demo`, `ASAAS_ALLOW_LIVE` ausente, Asaas Sandbox 200 e Asaas produção 401 pela sessão.
- Achado: nenhum plano tinha preço Asaas vendável (R$ 99,90 está só no Pro V3, em rascunho), então o checkout real devolvia `plan_unavailable`.
  Para testar, criei temporariamente o plano `teste_homolog` (mensal 9990 ativo, anual 89910 inativo). Pro V3 não foi tocado.
- Cliente fictício `cus_000010580238` criado no Sandbox: sem e-mail, sem telefone, `notificationDisabled=true`.
- **Checkout Pix pelo app publicado** (login do usuário demo): HTTP 303 para `sandbox.asaas.com/i/…`. No Sandbox:
  assinatura `sub_9w8bk3kadiyqm6iy` (99,90 MONTHLY PIX, referência externa `workspace:checkout`), com 1 cobrança PENDING.
  Plano do workspace continuou Starter. **Comprova:** `ASAAS_API_KEY` e `SUPABASE_SERVICE_ROLE_KEY` da Vercel funcionam juntas.
- Reversão no Sandbox: assinatura e cliente excluídos (`deleted: true`), depois de conferir a referência externa.
- Reversão no banco: `scripts/billing/plano_teste_reverter_r20261227024335376.sql`, com IDs literais e contagem exata por passo.
  Na assinatura, só `asaas_customer_id` foi alterado, com trava; abortaria diante de qualquer outra diferença.
  Ensaiado localmente com mudança concorrente (abortou sem sobrescrever) e sem ela (reverteu).

| Medida | Antes | Depois |
|---|---|---|
| md5 da assinatura (sem `updated_at`) | `fd58f5c7…8f5b` | `fd58f5c7…8f5b` |
| checkouts / pagamentos do workspace | 0 / 0 | 0 / 0 |
| Pro V3 | draft | draft |
| md5 das versões do plano `pro` | `ed2d9bf0…e0e9` | `ed2d9bf0…e0e9` |
| md5 de todos os preços | `d323e354…7e07` | `d323e354…7e07` |
| planos no catálogo | 5 | 5 |

**Não validado:** webhook (P2), confirmação de pagamento e ativação (A2), cancelamento, conciliação e demais itens (A3–A9).
**Pendente para vender:** um plano com preço Asaas ativo. Isso exige autorizar a ativação do Pro V3 ou outro plano: decisão do proprietário.

## Rodada 17: Studio 5.0 publicado na homologação (27/12/2026)

- **Código:** `claude/zellon-studio-5` integrada por fast-forward em `claude/zellon-estabilizacao` (commit `3a0831e`). Sem merge na `main`.
- **Deploy:** `dpl_AY1ACKRhr4WBDsLnfa8bQ6WGMfDW`, alvo produção do projeto criaflow-demo, com as variáveis desse ambiente. Promovido em `criaflow-demo.vercel.app` às 15:5x UTC, fora da janela da conciliação (09:23 UTC).
- **Rollback:** o deployment anterior `dpl_EseZS4DDmN6deLidoq5HHxSmhZKJ` continua READY. Para voltar:
  `POST https://api.vercel.com/v10/projects/prj_sA6eWdtdbONOjoE3oijVVFKOfIH9/promote/dpl_EseZS4DDmN6deLidoq5HHxSmhZKJ?teamId=team_6C2jF5mD40rPOnoxRTpOHMju`
  Ou, no painel da Vercel: Deployments → EseZS4DDm → Promote.
- **Verificado sem login:**
  - `/`, `/login`, `/signup`, `/privacy` e `/terms` respondem 200;
  - webhook Asaas sem token e com token falso respondem 401;
  - conciliação sem token responde 401;
  - o Studio sem login redireciona para `/login`;
  - o CSS publicado contém `.dark .studio5`.
- **Banco inalterado:**
  - 57 migrations;
  - teste Asaas `r20261227031620152` aberto, com o plano de teste e 2 travas;
  - assinatura de regressão com md5 `fd58f5c7…8f5b`, igual ao backup;
  - 0 checkouts e 0 eventos de cobrança.
- **Antes da publicação (local, mesmo commit):**
  - e2e do Studio, tela dividida, editor de cards e layout: 72 passaram, 0 falharam;
  - homologação longa (MP4 de 30 s a 3 min): 6 de 6.
- **Pendente:** validação com login no domínio publicado (edição, legendas automáticas com Groq real e exportação).

## Rodada 18 — Padronização global dos editores (27/12/2026)
- **Escopo:** só interface (V1.0). Editor de vídeo, Auto Clips, Card Editorial e Tela Dividida em tela cheia, com os tokens do Editor de vídeo; o cabeçalho compartilhado reserva o lugar do assistente; as abas dos painéis quebram linha. Nenhuma regra de negócio, banco, API, cobrança, IA ou motor foi alterado.
- **Commit:** `a420152` (branch `claude/zellon-editores-padrao`; `claude/zellon-estabilizacao` avançada por fast-forward).
- **Deploy da homologação:** `dpl_GWvZfB6ZcFfmK1utJdewnaPTCHaG`, promovido para criaflow-demo.vercel.app. **Rollback:** promover `dpl_AY1ACKRhr4WBDsLnfa8bQ6WGMfDW` (Studio 5.0).
- **Medições (app local, 4 editores × 5 tamanhos):** moldura = janela inteira; navegação geral oculta no editor e restaurada ao sair (desktop e celular); 0 rolagem horizontal; 0 botões fora da tela (antes, 1 aba escondida na Tela Dividida); o assistente não cobre nenhum controle; tokens computados idênticos (#0d101b, #161927, #7857ed, #30344a, #a6abc1, #f1f2f7); cabeçalho de 48 px nos quatro.
- **Regressão:** tsc e eslint limpos; next build sem avisos; e2e dos editores com 74 aprovados, 0 falhas e 6 pulados (suíte longa, desligada por padrão), incluindo Auto Clips com MP4 real.
- **Checagens pós-deploy:** páginas públicas 200; webhook sem token e com token falso 401; editor sem login 307; homologação com 57 migrations; teste Asaas aberto intacto (plano e 2 gatilhos presentes, 0 checkouts, 0 eventos, assinatura sem alteração desde 02:49 UTC).

## Rodada 19: Tela Dividida, 3 correções indispensáveis (27/12/2026)
- **Escopo:** só interface. Sem mudanças no motor de render, banco, cobrança ou produção.
  - `lib/editor/reliable-save.ts` (novo);
  - `create/split/[id]/{editor,page}.tsx`;
  - `SaveStatus` com o rótulo marcado, para o celular mostrar o ícone.
- **1. Salvamento confiável e recuperação:**
  - cada alteração vira rascunho imediato no navegador e é enviada após 0,7 s;
  - "Salvo" só aparece com a confirmação do servidor, quando a versão confirmada é igual à atual e o `update … select` afetou exatamente uma linha;
  - novas tentativas automáticas (2 s até 30 s), ao voltar a conexão e ao esconder a página;
  - aviso ao sair com algo pendente;
  - faixa "Restaurar alterações / Descartar" na próxima abertura, que avisa quando o servidor tem versão mais nova.
- **2. Sem exportação duplicada:** "Gerar vídeo final" fica desabilitado quando a configuração, os vídeos e as legendas são os da última exportação. Vale na sessão (assinatura) e ao reabrir (`render_status` em verificação ou pronto, que o banco volta para `draft` ao mudar a configuração).
- **3. Exportar pelo cabeçalho:**
  - no celular, abre um painel inferior (diálogo modal com foco preso; Esc e toque fora fecham), sem rolar;
  - no desktop, continua levando ao bloco do painel;
  - o progresso da exportação aparece no cabeçalho também no celular.
- **Testes, app local:**
  - recuperação: 8/8 (recarregar e fechar a aba com a gravação bloqueada; restaurar; descartar; aviso ao sair);
  - salvamento: 12/12, incluindo offline, que nunca mostra "Salvo" e salva sozinho ao voltar, e resposta 200 sem linha gravada, que não mostra "Salvo";
  - exportação real: MP4 H.264 1080×1920, 30 fps, AAC, 1,6 MB; a Biblioteca ganhou exatamente 1 mídia (16 → 17);
  - bloqueio de duplicidade: após concluir, ao recarregar, e liberação ao mudar a divisão;
  - celular: painel sem rolar, foco, Esc e toque fora;
  - responsividade: 4 editores × 5 tamanhos, sem rolagem horizontal e sem botões cortados.
- **Regressão:** e2e editorial com 74 aprovados, 0 falhas e 6 pulados (suíte longa), incluindo os 7 de `split.spec.ts` com MP4 real; tsc, eslint e build limpos.
- **Risco residual registrado:** `docs/telasplit/RISCO_EXPORTACAO_SIMULTANEA.md`.
- **Deploy da homologação:** `dpl_DW1itqR6q5trDEU7rWy21rox22Q2` (commit `4360c6a`), promovido para criaflow-demo.vercel.app. **Rollback:** promover `dpl_GWvZfB6ZcFfmK1utJdewnaPTCHaG` (rodada 18).
- **Checagens pós-deploy:** páginas públicas 200; webhook sem token e com token falso 401; editor sem login 307; 57 migrations; teste Asaas aberto intacto.

## Rodada 20: Tela Dividida, trava de exportação entre dispositivos (27/12/2026)
- **Migration 62** `split_render_lease`, aplicada só na homologação:
  - coluna anulável `render_lease`;
  - gatilho que limpa a concessão fora de "rendering";
  - `set_split_render_state(+p_lease)` recusa outro dispositivo com 55P03;
  - `renew_split_render`.
- **Cliente:** concessão por navegador em localStorage, renovação a cada 20 s, mensagem própria, aviso de "interrompida" após 2 min.
- **Backup:** antes da aplicação foram registrados o md5 da função, as contagens e o md5 de `split_projects`. Depois da aplicação e dos testes, o md5 de `split_projects` ficou idêntico (`2acbd5d0…`).
- **Rollback:** `supabase/rollback/20270108_rollback_migration_62.sql`. No local: aplicar → reverter (md5 original `55c0787a…` restaurado, coluna e gatilho removidos) → reaplicar. As 3 funções têm md5 idêntico entre local e homologação.
- **Testes:**
  - SQL, 13/13 no local e 13/13 na homologação (transação abortada, nada gravado): só um dispositivo inicia; chamada antiga sem concessão recusada; erro atrasado de outro dispositivo não derruba; renovação só pelo dono; falha libera na hora; concessão abandonada expira após 120 s e protege antes disso; mesmo navegador reinicia; cancelar limpa; `render_lease` não é gravável pelo usuário.
  - Navegador real, 2 dispositivos isolados, 8/8: clique simultâneo exporta só 1 (Biblioteca +1); falha no envio libera e o outro conclui logo depois; aba fechada no meio bloqueia o outro dispositivo, que exporta normalmente após 2 min reais.
- **Regressão:**
  - e2e editorial: 74 aprovados, 0 falhas, 6 pulados;
  - domínio: 422/422;
  - banco limpo com todas as migrations + RLS: 403 + 64 + 173 aprovados;
  - tsc, eslint e build limpos.
- **Deploy da homologação:** `dpl_5wd8vdg9fTJ64LF66D5EYtsyYPvC` (commit `1c43841`), promovido. **Rollback do app:** `dpl_DW1itqR6q5trDEU7rWy21rox22Q2`.
- **Checagens:** páginas públicas 200 (inclui `/forgot-password`), webhook com token falso 401, editor sem login 307, teste Asaas aberto intacto (plano, 2 gatilhos, 0 eventos).
- **Consolidação da versão:** `docs/RELEASE_V1_BRASIL.md`.

## Rodada 21 — D1: checkouts abandonados no Asaas (homologação, 28/12/2026)
- **Migration 63** (`billing_asaas_abandon`): 2 colunas anuláveis + 3 funções só para o servidor. Aplicada na homologação; md5 idêntico ao local; navegador (anon/authenticated) sem permissão de execução. Rollback local testado: aplicar → reverter (0 funções/0 colunas) → reaplicar.
- **Testes novos (9), banco real + Asaas falso:**
  - prazo por forma de pagamento (inclui boleto com fim de semana);
  - matriz de decisão (pago/em análise/estornado preservam);
  - abandono com auditoria e nova contratação sem duplicar (mesmo cliente, 1 checkout aberto);
  - evento tardio da assinatura antiga não derruba a nova;
  - boleto em compensação e simulação não removem nada;
  - pagamento tardio preservado; renovação em atraso intocada;
  - pagamento confirmado durante a remoção = conflito auditado, período pago mantido;
  - duas conciliações simultâneas removem 1 vez; já removida no Asaas = `already_ended`;
  - erro do Asaas libera a reserva; permissões.
- **Regressão:** banco 412/412; rotas 64 (7 skip); worker 173 (10 skip); domínio 422/422; conectores 79/79; scripts 7/7; tsc, eslint e build limpos.
- **Publicação:** `dpl_A5nC3NuYPTG9Vjd2GCG2UwFvisAJ` (modo simulação). Páginas públicas 200; conciliação sem token 401; webhook com token falso 401; cobrança da conta de teste continua "Pagamento pendente".
- **Pendente:** remoção real no Sandbox da fatura controlada `sub_g7o6i35r5d94ihzn`, após o pagamento da fatura de teste.

## Rodada 22: Asaas Sandbox de ponta a ponta (28/12/2026, homologação)
Credencial: a chave Sandbox salva no ambiente e injetada pelo proxy (nunca lida, exibida ou gravada). Endereço exclusivo `api-sandbox.asaas.com`.

| Etapa | Ação | Resultado |
|---|---|---|
| Identificação | `pay_0_w946o4ngzgt51a` → `sub_jkhdqrmwodzlzkae` → referência externa `eb14b02a…:131bc9cf…` (workspace autorizado) | ✅ Fatura controlada D1 (`pay_0_xgm2bix301do9w`) não tocada |
| Pagamento | `POST /v3/sandbox/payment/{id}/confirm` | ✅ `CONFIRMED` |
| Webhook | `PAYMENT_CONFIRMED` recebido em 6 s, `applied` | ✅ |
| Ativação | Starter → `teste_homolog`, ativo até 27/01 23:59 (Brasília); checkout `completed`; auditoria `billing.plan_changed` | ✅ Tela: "Plano Pro (TESTE homologação) · Ativa" |
| Conciliação | Asaas × banco, 3 cobranças: id, status, valor e vencimento iguais | ✅ |
| Cancelamento (app, 2 cliques) | Assinatura removida no Asaas; cobrança de janeiro excluída; `SUBSCRIPTION_DELETED` e `PAYMENT_DELETED` aplicados; acesso mantido até o fim do período (`cancel_at_period_end`) | ✅ |
| Estorno | `POST /v3/payments/{id}/refund` | ✅ `REFUNDED`; webhook em 2 s; volta imediata ao Starter; auditoria |
| D1, verificação prévia | Candidatas no banco (sem idade mínima) = só `sub_g7o6i35r5d94ihzn`. Regra aplicada ao estado real: controlada = `abandon` em 29/12 09:23 UTC; paga/estornada = `keep` (payment_activity) | ✅ Só a abandonada elegível será afetada |
| D1, cancelamento real | `ASAAS_ABANDON_CANCEL=1` só no projeto de homologação (`dpl_7368LQoZ44gyyYYpGCUYQpXHyo7p`) | ⏳ Conciliação de 29/12 09:23 UTC; conferência agendada para 09:45 |
| D1, conferência (29/12 16:25 UTC) | Conciliação executou às 10:12:09 UTC. Asaas Sandbox: `sub_g7o6i35r5d94ihzn` INACTIVE/deleted=true; `pay_0_xgm2bix301do9w` e `pay_0_nxx742li9r3b8o` deleted=true. Banco: checkout `26a59ed6` expired com `abandoned_at`; assinatura de `e9fa33fd` provider_status canceled; audit 390 `billing.checkout_abandoned` result=abandoned. Paga `sub_ckrtbmhlrrsinhs8` (eb14b02a) ACTIVE, sem audit de abandono | ✅ D1 real validado |
| Renovação, etapa 2 | Cobrança `pay_0_woqgefomacl2p8` (vencimento 28/01/2027, PENDING, ref. `eb14b02a…`) já existe | ⏸ Confirmação sandbox, cancelamento, estornos, remoção de `ASAAS_ABANDON_CANCEL` e limpeza de dados **não executados**: aguardam decisão do fundador (o workspace eb14b02a está em uso na validação do Auto Clips) |

**Defeitos menores (código congelado, só registrados):**
- **D2 (visual):** a tela de cobrança mostra "renovação/vale até 28 de janeiro", mas o período termina em 27/01 23:59 em Brasília (a data parece exibida em UTC).
- **D3 (conciliação):** depois do cancelamento, `billing_payments` mantém a cobrança de janeiro como `PENDING`, embora o Asaas a tenha excluído. Causa provável: a listagem de cobranças de uma assinatura removida não devolve as excluídas. Sem efeito no plano nem no D1; pode exibir no histórico uma cobrança que não existe mais.

## Rodada 23: precisão comercial e recontratação (28/12/2026, homologação)

**Correções publicadas:**

| Defeito | Correção | Evidência |
|---|---|---|
| D2: data de renovação um dia depois | Datas no horário de Brasília; data pura sem deslocamento | Tela: "Próxima renovação em 28 de janeiro" para o período que termina em 28/01 23:59 (Brasília); "Itens mensais contam a partir de 01 de dezembro" |
| D3: cobrança excluída continuava "Aguardando pagamento" | Migration 64 + sincronização marca `DELETED` o que sumiu da listagem; o histórico não mostra link de fatura excluída | 2 testes novos; md5 na homologação = local; rollback testado |
| D4: após estorno ou inadimplência o cliente não conseguia recontratar sozinho e havia risco de cobrança dupla | A tela mostra a contratação e o histórico (para pagar a cobrança vencida); ao recontratar, a assinatura anterior é relida e encerrada no Asaas se ainda estiver ativa | 3 testes novos (estorno sem cancelar, inadimplência após a carência, assinatura já encerrada). **Asaas real:** recontratação pelo app criou 1 assinatura nova com o mesmo cliente; só 1 assinatura ativa; pagamento confirmado → plano ativo |
| Texto comercial de armazenamento | "Disponível hoje: até 200 MB… O plano prevê 50 GB, que ainda não está disponível…" e aviso na tela de contratação | Tela publicada |

**Regressão:** banco 417/417; rotas 64 (7 skip); worker 173 (10 skip); tsc, eslint e build limpos.

**Infraestrutura, fatos lidos:**
- Supabase organização Free; projeto marcado como produção pausado.
- Vercel Hobby.
- Armazenamento global: 526 MB de 900 MB.
- Worker ativo (batimento a cada minuto).
- Limpezas da lixeira agendadas para 30 dias, nenhuma atrasada.

## Rodada 25 — Zernio com chave real (28/12/2026, homologação)

Segredos ZERNIO_API_KEY, ZERNIO_SELF_CONNECT e APP_URL cadastrados pelo responsável (valores não vistos).

| Verificação | Resultado |
|---|---|
| Fila antes de ativar a chave | 3 contas Zernio, todas fictícias e **pausadas**; nenhuma publicação reivindicável |
| worker-tick v11 | `zernio_configured:true` desde 17:14 UTC; concorrência 8; sem erros |
| Sincronização de saúde (Zernio real, só leitura) | contas fictícias → `needs_reauth` (IDs inexistentes na Zernio): correto |
| zernio-connect `status` | `{"ready":true}` |
| Sem login / sem JWT / GET | `unauthorized` / 401 / `method_not_allowed` |
| `start` (dono do workspace de teste) | perfil isolado criado na Zernio + link HTTPS para instagram.com (não aberto); escrita aceita, sem 402 |
| 2º `start` simultâneo | `connection_in_progress` |
| `finalize` com conta de outro cliente (@pipocoumemes) | `account_unverified` |
| `start` em workspace alheio | `forbidden` |
| Cancelamento | perfil vazio apagado na Zernio (3 → 2); reserva removida; nenhuma conta criada |

Não validado (depende de pessoa/aprovação): autorização OAuth no Instagram, reconexão/desconexão de conta real,
agendamento + publicação real. Limite atual da conta Zernio: 60 req/min (faixa até 2 contas).

## Auto Clips: jornada completa na homologação (29/12/2026)

Autorização: cota de IA até US$ 0,01 com vídeo sintético de cerca de 1 min. Ambiente: homologação `oejdfucnvrsusdbjkfmm`, workspace sintético `eb14b02a`.

| Etapa | Evidência | Resultado |
|---|---|---|
| Importação | `zellon-teste-sintetico-autoclips.mp4` (60,5 s, 1280x720, fala espeak pt-BR, 14,8 MB) → media `6f507287` ready | ✅ |
| Transcrição automática | 1 job, 61 s faturados, 13 trechos, idioma pt; 3 s de espera | ✅ Erros reais: "forte"→palavrão (2x), "corte"→"Codate", "porque"→"poda", "Zellon"→"ZELON" |
| Cortes inteligentes (IA) | 1 requisição `gpt-oss-20b`, 787 + 261 tokens; 2 cortes (0:00–0:29 nota 85; 0:30–1:00 nota 80), 0 descartados | ✅ |
| Personalização | Título, enquadramento 0,3, estilo karaokê, filtro `clean`, 720p, só 1 corte aprovado | ✅ |
| Exportação MP4 | `corte-1.mp4`: H.264 720x1280 30 fps + AAC, 29,65 s, 11,0 MB; legenda queimada visível; áudio alinhado à origem em 0,00 s | ✅ |
| Biblioteca | media `95285db3` "Teste V3.1 — dicas de vídeo curto" ready 720x1280 29 653 ms, no mesmo workspace | ✅ |
| Edição no Studio | Projeto `c44eb17f`: 1 clipe, 9 legendas na faixa; nome e estilo (karaokê→bold) gravados no banco | ✅ |
| Isolamento | Usuário de outro cliente (JWT simulado, RLS): 0 mídias, 0 transcrições, 0 projetos, 0 registros de IA desse workspace | ✅ |
| Consumo de IA | ai_requests 82→83 (+228 µ$); transcribe_jobs 10→11 (+678 µ$) | ✅ **Total US$ 0,000906** (9% do autorizado). A análise foi pedida 2 vezes (o script falhou num seletor e foi repetido); a 2ª veio do cache de idempotência de 10 min (`lib/ai/clips-cache.ts`), sem nova chamada nem novo registro |

- **Defeito encontrado e corrigido:** a legenda queimada no MP4 trazia um palavrão que a transcrição ouviu no lugar de "forte".
  - Correção: `caption-safety.ts` + aviso no Auto Clips (`clips-caption-warning`) e no Studio (`captions-review`).
  - Não censura nem bloqueia; orienta gerar sem legenda ou corrigir no Studio.
  - Testes: 3 de domínio + 1 e2e.
  - Conferido na homologação (`dpl_JD7hYCH3bPgLQyfkg6SiPx2aBMU7`; regressão e2e-render 110 ok, 6 pulados, 0 falhas; domínio 474 ok): sem aviso no corte 0:13–0:45, que não tem a palavra; com aviso ao ajustar para 0:09. Nenhuma chamada paga nessa conferência.
- **Limites:** o vídeo é sintético (voz espeak, fala sem rosto). Não prova a precisão com voz humana real, sotaques, música de fundo ou vários falantes.
- **Observação:** há 3 mídias "Vídeo sem título" em `uploading` no workspace sintético, de testes anteriores. Não foram removidas: aguardam o inventário de limpeza.

## V4.0 Intelligent Clipping — 2.1 a 2.5 (29/12/2026, homologação)
- Domínio: 498 testes passados. e2e-render: 114 passados, 6 ignorados, 0 falhas (inclui 4 novos da V4).
- Homologação (cliente do Auto Clips, sem IA e sem cota, `scratchpad/v4/h1.cjs`): transcrição salva com tempos reais →
  cortes sem IA → confirmação da legenda bloqueia "gerar" até marcada → projeto no Studio → remoção de silêncios
  (suave −1,8 s / equilibrado −2,6 s / dinâmico −3,5 s; aplicar e desfazer) → zonas seguras das 4 redes com alertas.
  Nenhuma chamada a /api/studio/transcribe ou /clips; nenhum erro de página.
- Revalidação da correção 2.1 com nova transcrição: **não executada** (limite total de transcrição do ambiente;
  aumentar cota não está autorizado). Coberta por teste unitário com os tempos reais medidos.
- Reenquadramento: protótipo isolado, 5 testes de lógica; não integrado.
- Dados criados: mídia `zellon-v4-palavras-pausas-b` (sem transcrição) e 1 projeto do Studio no workspace do Auto Clips. Nada excluído.

## V4.1 (29/12/2026, homologação)
- Domínio 507 passados; e2e-render 117 passados, 6 ignorados, 0 falhas (novos: confirmação no Auto Clips, toque no
  celular, transcrição antiga).
- Transcrição real de 27 s (`zellon-v41-palavras-27s`): 300 µ$, sem alterar cotas; tempos e legendas conferidos
  contra o roteiro (scratchpad `v4/v41-check.ts`, `v4/v41-audio.ts`, `v4/v4-old-audio.ts`).
- Homologação (`v4/h2.cjs`, sem IA): pede análise de áudio local; cortes dentro das pausas reais; aplicar 1→3,
  desfazer/refazer; ajuste da legenda ao TikTok elimina alertas nas 4 redes; nenhuma chamada paga; 0 erros.
- Dados criados (nada excluído): mídia `zellon-v41-palavras-27s` + transcrição; 1 projeto do Studio no workspace do
  Auto Clips.

## V6.0 — Creative Experience (2026-12-30)

- Domínio 534/534; web tsc/eslint/build OK; E2E 129 passed / 17 skipped / 0 failed; banco 459/459, rotas 64+7, worker 177+10.
- 17 skipped auditados: 6 `studio-long` (STUDIO_LONG) + 11 `export-queue-perf` (EXPORT_PERF, 11/11 em execução separada). Nenhum por falha.
- Homologação: 8 perfis, contas sem objetivo, Minha conta, IA desmarcada, mobile 390 px. 0 chamadas pagas. Detalhes: `docs/V6_0_CREATIVE_EXPERIENCE.md`.

## V5.1 Batch Export Engine (30/12/2026, homologação)
- Domínio: 524/524 (5 novos da fila). Web: tsc, eslint e next build OK.
- e2e completo: 126 aprovados, 17 pulados, 0 falhas (inclui `export-queue.spec.ts`, 5 testes com renderização real).
- Medição `export-queue-perf.spec.ts` (EXPORT_PERF=1, --workers=1): 11/11 (1/5/10 vídeos × 3 cenários + 60 s × 3 + sincronia 0 ms).
- Banco: RLS 459/459; rotas 64 aprovadas / 7 puladas; worker 177 aprovados / 10 pulados.
- Homologação (workspace sintético): Auto Clips com kit e logotipo; fila real 4/4; variante não troca o vídeo do projeto; tags na lista e nos detalhes.
- Custo: 1 chamada de IA paga acidental (US$ 0,000201, documentada em docs/V5_1_BATCH_EXPORT.md). Sem publicação e sem produção.
- Celular: não testado em aparelho físico (modo experimental).

## V5.0 Creative Productivity (29/12/2026, homologação)
| Conjunto | Onde | Resultado | Tipo |
|---|---|---|---|
| Domínio | local | 519/519 | real |
| Banco 1→73 (RLS, rotas, worker) | PG16 efêmero | 459/459; 64 ok/7 pulados; 177 ok/10 pulados | real |
| e2e completo | Chromium local | 121 ok, 6 pulados, 0 falhas | real (Supabase falso) |
| Mig 73 aplicada + contagens + RLS + advisors | homologação | iguais; 11 políticas; nada novo | real |
| Kit, tags, busca sem acento, Studio, transcrição salva | homologação `dpl_BZcHyv…` | ok; 0 IA; 0 erros; dados de teste removidos | real |
| Exportação com kit (logotipo) nos Cortes automáticos | — | **não executado** | pendente |
Detalhes: [V5_SCOPE.md](V5_SCOPE.md).
