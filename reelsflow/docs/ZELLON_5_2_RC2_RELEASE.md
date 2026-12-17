# Zellon AI 5.2 RC2 — release consolidada (homologação)

- **Branch:** `claude/zellon-redesign`. O PR #35 continua em rascunho.
- **Homologação:** `criaflow-demo.vercel.app`, Supabase `oejdfucnvrsusdbjkfmm`, deploy `dpl_2vYRUNhm3r5J8sAqisEpjPjnVc8g`.
- **Migrations:** até a 50, todas na homologação. Nada foi aplicado em produção.
- **Não foram alterados:** produção, preços, Stripe, planos, orçamento e infraestrutura paga. Nada foi publicado em redes.

**Decisão: GO para a RC2 na homologação e para o beta controlado sem cobrança. NO-GO para lançamento comercial pago.** As condições estão na seção 7.

## 1. O que mudou nesta RC

| Item | Resultado |
|---|---|
| Descontinuação da Apify | Código arquivado em `archive/apify-5.2/`, fora do build, com README. `/api/media/provider` e `/api/integrations/apify/webhook` viraram stubs **410**, sem rede e sem banco. A interface foi removida e o Auto Clips voltou à versão validada antes da Apify (diff vazio contra `c50a861`). Nenhuma variável `APIFY_*` está configurada. |
| Garantia de "nenhuma chamada à Apify" | `supabase/tests/route/apify-discontinued.int.ts`: as rotas respondem 410 sem chamar `fetch`. Uma varredura do código de `apps/web` falha se aparecer o host da Apify, `APIFY_*`, cliente, import do arquivo morto ou componentes do provedor. Na homologação, as duas rotas respondem 410. |
| Banco | **Intacto.** A migration 50 foi mantida (0 linhas em `provider_imports`; orçamento global e por workspace = 0, ou seja, falha fechada). Não houve rollback: remover tabelas exige uma migration nova, e o ganho é nulo. |
| Auto Clips | Origens explícitas: **Biblioteca ou upload**, **Drive, Dropbox ou URL**, **YouTube (referência)**. O YouTube só identifica o vídeo e mostra a prévia oficial, com o aviso "O Zellon AI não baixa vídeos do YouTube". Continua havendo uma origem ativa por vez; a troca limpa a seleção e só o vídeo importado é selecionado (regressão 31/31). |
| Bug corrigido | `pnpm -r typecheck` estava quebrado: o pacote `domain` dava erro desde o 5.1 por falta dos tipos `URL`/`TextEncoder`, e os testes de banco tinham 19 erros de tipagem. Os 5 pacotes agora passam. |
| Correção do relatório RC1 | No 5.2 RC1, os totais "48" e "163" foram rotulados ao contrário. O certo é: rotas 48 (hoje 43) e worker 163. |

Commits: `e400abd`, `dd39ef4`, `48ed271` e o commit deste relatório.

## 2. Long Video Engine — estado real

| Capacidade | Estado | Evidência |
|---|---|---|
| Transferência em partes (Range + TUS, 6 MB) | Pronto | RC4: local até 1 GB; homologação 6/6 (Drive) |
| Upload/importação retomável e recuperação de falhas | Pronto | RC4: 9/9 cenários locais (queda, lease, `paused`→retomar, ETag) |
| Baixo consumo de memória no servidor | Pronto | RC4: o RSS não cresce com o arquivo (+21 a +24 MB para 500 MB e 1 GB) |
| Transcrição automática (Groq) | Pronto | O limite está configurado na homologação: 300 s por pedido e **teto total de 600 s**. Vídeos longos exigem ajustar esse limite. |
| Melhores momentos, cortes 15/30/45/60 s, legendas, exportação | Pronto | Regressão do Auto Clips 31/31; render real 78/78 |
| **Extração segmentada de áudio (> 30 min)** | **Não implementada** | Hoje a extração vai até 30 min, no navegador. Com 50 MB por arquivo, isso cobre os casos atuais. A estratégia está em `ZELLON_5_1_SMART_IMPORT.md` (item 8). Implementar exige mudar a rota de transcrição e a cota, o que foi adiado pelo escopo congelado. |
| 1 GB / 120 min | **Meta futura** | Depende do bucket acima de 50 MB (plano pago do Supabase), do item anterior e de um worker de mídia opcional. **O limite remoto continua em 50 MB.** |

## 3. Resultados dos testes (medidos nesta RC)

| Suíte | Resultado |
|---|---|
| Typecheck (`web`, `worker`, `domain`, `connectors`, testes de banco) | 5/5 sem erros |
| Lint (`apps/web`) | sem erros |
| Build de produção | ok |
| Unitários (domínio) | 388/388 |
| Banco (RLS, RPCs, Stripe, cotas, isolamento) | 337/337. Inclui `billing-stripe` (31) e `billing-catalog` (21). |
| Integração das rotas | 43/43, com 3 de guarda da Apify |
| Worker | 163 passaram, 5 ignorados |
| E2E (desktop + celular) | 96 passaram, 4 ignorados |
| Render real de vídeo (Chromium + ffprobe) | 72 + 6 longas = **78/78** (6 ignoradas na primeira rodada e executadas com `STUDIO_LONG=1`) |
| Homologação: varredura de 22 áreas × desktop/celular + acesso sem sessão | **45/45**: HTTP 200, sem erro de console, sem estouro horizontal, sem resquício da Apify |
| Homologação: isolamento entre clientes (beta4 → workspace do beta1) | **11/11** respondem 404 |
| Homologação: regressão Auto Clips/Smart Import | **31/31** |
| Homologação: rotas da Apify | 410 / 410 |

**Render longo medido:**

| Caso | Render | Arquivo | Pico do Chromium | Sincronia | SSIM |
|---|---|---|---|---|---|
| 30 s 1080p alta | 40,5 s | 14,4 MB | 2284 MB | 11 ms | 0,99 |
| 1 min 1080p alta | 74,3 s | 28,7 MB | 1356 MB | 16 ms | 0,99 |
| 3 min 1080p alta | 217,4 s | **86,7 MB** | 1463 MB | 16 ms | 0,99 |
| 3 min 1080p média | 212,9 s | **55,4 MB** | 2335 MB | 16 ms | 0,99 |
| 3 min 720p média | 105,4 s | 27,3 MB | 2118 MB | 16 ms | 0,99 |
| 1 min 720p alta | 35,0 s | 14,0 MB | 2028 MB | 16 ms | 0,99 |

Exportações de 3 min em 1080p passam de 50 MB. O editor estima o tamanho e bloqueia **antes** de renderizar; o caminho é usar 720p.

As evidências estão em `docs/evidencias/zellon-5-2-rc2/`.

## 4. Bugs e limitações restantes

| # | Item | Gravidade | Tipo |
|---|---|---|---|
| 1 | Transcrição limitada a 600 s no total e 300 s por pedido (configuração da homologação). Inviável para uso comercial sem ajuste. | Alta para o lançamento | Configuração e decisão |
| 2 | Cotas comerciais por plano desligadas (`enforce_plan_quotas = false`) e **sem valores** nos planos (`ai_credits_month` e `video_processing_minutes_month` ausentes) | Alta para o lançamento | Decisão |
| 3 | Os planos prometem armazenamento (10 GB a 1 TB) acima do que a infraestrutura atual sustenta | Alta para o lançamento | Decisão |
| 4 | Render no navegador com pico de 1,4 a 2,3 GB de RAM no Chromium. Risco em celulares modestos. | Média | Limitação técnica |
| 5 | A importação longa só avança com a página aberta (sessão do usuário, cerca de 1 h) | Média (inócua com 50 MB) | Limitação técnica |
| 6 | Extração segmentada de áudio acima de 30 min | Baixa com 50 MB | Não implementado |
| 7 | Dropbox sem teste real (falta um arquivo autorizado) | Baixa | Pendente de dado |
| 8 | 3 min em 1080p não cabe em 50 MB | Baixa (bloqueado antes, com mensagem) | Limitação de infraestrutura |

Nenhum bug funcional novo foi encontrado na varredura das 18 áreas. Os 6 "erros" da primeira passada eram falsos positivos do próprio script de auditoria (ver seção 8).

## 5. Custos estimados

**Medido** (homologação, tabela `ai_requests`): um pedido de IA de texto custa em média **US$ 0,00076** (agente, n=49), com máximo de US$ 0,0035. O assistente custa US$ 0,00027 e a análise de cortes US$ 0,00016. A transcrição está configurada a **US$ 0,04 por hora de áudio** (`whisper-large-v3-turbo`).

O render roda **no navegador**, sem custo de servidor. O motor de importação usa funções curtas da Vercel.

| Por workspace ativo/mês (no teto atual da homologação) | Cálculo | Custo |
|---|---|---|
| IA de texto: 800 pedidos/mês (`workspace_monthly_requests`) | 800 × 0,00076 (pior caso 0,0035) | US$ 0,61 (pior caso 2,80) |
| Transcrição: 12 000 s/mês (`workspace_monthly_seconds`) | 3,33 h × 0,04 | US$ 0,13 |
| Armazenamento: 10 GB (Starter cheio) | preço por GB **a confirmar** | — |
| Transferência (prévias e downloads) | ~3× o armazenado; preço **a confirmar** | — |

| Custos fixos e de terceiros | Valor |
|---|---|
| Supabase pago (necessário para mais de 50 MB por arquivo, backups e uso comercial) | **a confirmar** na página de preços |
| Vercel (plano e uso de funções) | **a confirmar** |
| Stripe (taxa por transação no Brasil) | **a confirmar** |
| Zernio (parceiro de publicação) | **a confirmar** por plano contratado |

**Conclusão:** IA e transcrição custam menos de US$ 1 por cliente por mês nos tetos atuais. O custo dominante é **armazenamento e transferência**, que ainda não foram medidos.

**Proposta de cotas mensais (rascunho, NÃO aplicada; exige aprovação):**

| Plano | Créditos de IA | Minutos de transcrição | Custo médio de IA | Pior caso |
|---|---|---|---|---|
| Starter | 200 | 120 | US$ 0,23 | US$ 0,78 |
| Business | 600 | 400 | US$ 0,72 | US$ 2,37 |
| Pro | 1 500 | 1 000 | US$ 1,81 | US$ 5,92 |
| Premium | 4 000 | 3 000 | US$ 5,04 | US$ 16,00 |

Também recomendo reduzir `storage_bytes` dos rascunhos (Business 250 GB, Pro 512 GB, Premium 1 TB) até haver medição de transferência, ou precificar o armazenamento separadamente.

## 6. Dependências comerciais (decisões do responsável)

1. **Preços:** nenhum preço está cadastrado (`billing_prices` = 0; nenhum em modo produção). Business, Pro v2 e Premium continuam em **rascunho**.
2. **Cotas:** aprovar ou ajustar a tabela da seção 5, depois ligar `enforce_plan_quotas`.
3. **Limites de transcrição** para produção (substituir o teto de 600 s da homologação).
4. **Armazenamento:** contratar o plano pago do Supabase ou reduzir as promessas dos planos.
5. **Stripe:** chaves de produção, produtos e preços, e o webhook de produção. Nada disso foi configurado.
6. **Produção:** aplicar as migrations até a 50. O estado da produção **não foi verificado** (acesso negado nesta sessão). Também falta revisar o PR #35 e fazer o merge na `main`.
7. **Redes sociais:** aprovação da Meta e do TikTok e plano do Zernio. Hoje parte das conexões é feita pela equipe.
8. **Jurídico:** a política de privacidade ainda é rascunho (`POLITICA_PRIVACIDADE_RASCUNHO.md`); faltam os termos de uso.

## 7. Checklist de lançamento

- [x] Funcionalidades validadas na homologação (45/45 áreas, 31/31 Auto Clips, 78/78 renders)
- [x] Isolamento entre clientes (337 testes de banco + 11/11 na homologação)
- [x] Stripe testado com simulação (31 + 21 testes: assinatura, idempotência, cancelamento, downgrade, reconciliação)
- [x] Download do YouTube removido; nenhuma chamada à Apify é possível
- [x] Typecheck, lint, build, unitários, banco, integração, E2E e render: verdes
- [ ] Preços e cotas aprovados e cadastrados (decisão)
- [ ] Limites de IA e transcrição de produção definidos (decisão)
- [ ] Infraestrutura de armazenamento contratada ou planos ajustados (decisão e custo)
- [ ] Migrations 1–50 aplicadas em produção, com backup e rollback testados (autorização)
- [ ] Stripe em modo produção, com uma compra real de valor mínimo e estorno (autorização)
- [ ] Política de privacidade e termos publicados (jurídico)
- [ ] Conexões oficiais das redes aprovadas (externo)
- [ ] PR #35 revisado e merge na `main` (autorização)

**GO/NO-GO**
- **GO:** RC2 na homologação e continuidade do beta controlado, sem cobrança.
- **NO-GO:** lançamento comercial pago, até concluir os 7 itens abertos. Nenhum deles é de código: todos dependem de decisão, autorização, contratação ou terceiros.

## 8. Notas de método

- Os falsos positivos da varredura foram corrigidos **no script**, não no app:
  - "404 B" era o tamanho de um arquivo na Biblioteca;
  - "importar vídeo" vinha do título legítimo "1. Selecionar ou importar vídeo";
  - "botão sem nome" era o link do logo, que tem nome acessível "Zellon AI" via `role="img"`.
- Os resultados finais (45/45) vieram da segunda execução, já com o script corrigido.
- Nenhuma chamada paga foi feita nesta RC. Os custos de IA vêm de pedidos já registrados na homologação.
