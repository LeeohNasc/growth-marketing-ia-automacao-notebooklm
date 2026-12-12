# Zellon AI — Implementação de Inteligência Artificial (Beta controlado)

Data: 12/12/2026 · Branch: `claude/zellon-redesign` · Status: **BLOQUEADO (sem credencial do provedor) — ~75%**

> Regra seguida: nada abaixo está marcado como PASS sem ter sido executado. Testes **SIMULADOS** (provedor falso
> local) estão separados das chamadas **REAIS** ao modelo, que **não foram executadas** porque a credencial da Groq
> não existe em nenhum ambiente autorizado (nem no ambiente da sessão, nem no Vercel `criaflow-demo`).

---

## 1. Arquitetura

```
Navegador (Composer / IA) ──POST /api/ai──▶ Next.js (servidor, Node)
                                              │ 1. mesma origem, corpo ≤16 KB, JSON, UUID, função permitida
                                              │ 2. sessão Supabase (401 sem login)
                                              │ 3. validação zod (limites por campo)
                                              │ 4. contexto mínimo via RLS (nome do workspace, voz da marca, redes)
                                              │ 5. cache 10 min (mesmo usuário+workspace+entrada)
                                              │ 6. ai_begin (Postgres, SECURITY DEFINER, trava global):
                                              │    papel ≥ editor · ligado · ritmo/min · concorrência ·
                                              │    cota diária usuário · diária/mensal workspace · total global · orçamento US$
                                              │ 7. Vercel AI SDK generateText + Output.object (JSON Schema estrito)
                                              │    → Groq (timeout 25 s; calendário 55 s; 1 nova tentativa)
                                              │ 8. ai_finish (tokens reais, custo, latência; token secreto de fechamento)
                                              │ 9. pós-processamento determinístico (tamanhos, duplicatas, hashtags)
                                              ▼
                                        resposta editável — nunca publica, agenda nem grava conteúdo
```

- **Chave do provedor só no servidor** (`GROQ_API_KEY`, `import "server-only"`; CSP do navegador não permite falar com o provedor).
- **Nada de prompt ou resposta no banco**: só métricas (tabela `ai_requests` não tem colunas de conteúdo).
- **Determinístico, sem IA**: "Melhores horários" (estatística sobre `social_posts` reais), limpeza de hashtags, limites de tamanho.
- AI Gateway da Vercel **não** usado: acrescentaria um intermediário e custo sem benefício para um provedor único; o SDK fala direto com a Groq.

## 2. Provedor e modelos

| Uso | Modelo (configurável) | Por quê |
|---|---|---|
| Rápido/barato (`AI_MODEL_FAST`) | `openai/gpt-oss-20b` | legenda, reescrita, adaptação, hashtags, assistente |
| Capaz (`AI_MODEL_SMART`) | `openai/gpt-oss-120b` | calendário editorial e análise (mais julgamento/saída longa) |

- Fonte: documentação pública da Groq lida em 12/12/2026 (modelos "production", ambos com JSON Schema estrito; Llama 3.1-8B/3.3-70B com desativação já ocorrida — **não usados**).
- **Não verificado ainda**: a lista de modelos disponível *para a conta* (`GET /openai/v1/models`) — exige a chave. Primeiro passo quando a chave existir.
- Preços cadastrados (US$/1M tokens, entrada/saída): 20b 0,17/0,36 · 120b 0,33/0,71 — **conferir em groq.com/pricing** antes do Beta; se o real for menor, as estimativas abaixo são conservadoras. Modelo sem preço cadastrado = IA "não configurada" (não roda sem controle de custo).
- Dependências: `ai@7.0.184`, `@ai-sdk/groq@4.0.88` (versões fixas, publicadas há mais de 2 semanas).

## 3. Funcionalidades

| # | Função | Onde | Estado |
|---|---|---|---|
| IA1 | Legenda: tema, objetivo, rede, público, tom, idioma, info adicional; Gerar, Gerar de novo, Encurtar, Expandir, Melhorar, Mais persuasivo, Copiar, Aplicar ao Composer | Composer → "Criar com IA" (painel lateral) | implementado; SIMULADO PASS; REAL não executado |
| IA2 | Adaptar para Instagram/Facebook/TikTok/YouTube (diferenças qualitativas; nenhum limite de caracteres inventado — só o limite do próprio app, 2.200) | painel → Adaptar | idem |
| IA3 | Hashtags: sem repetidas, sem as já presentes no texto, sem "engajamento" (#viral, #fyp, #follow4follow…), máx. 8 por padrão (3–15), editáveis, sem promessa de alcance | painel → Hashtags | idem |
| IA4 | Calendário 7/15/30 dias: tema, formato, legenda, CTA por dia; Copiar / "Usar no Composer"; **não cria nem agenda nada** | IA → Calendário editorial | idem |
| IA5 | Assistente: só dados do workspace autorizado (nome, voz da marca, redes conectadas via RLS); histórico de no máx. 4 mensagens, não gravado | IA → Assistente | idem |
| IA6 | Análise: clareza, objetivo, tom, CTA, adequação (forte/adequado/fraco) + melhorias + versão melhorada; aviso explícito de que **não é previsão de desempenho** | painel → Analisar | idem |
| IA7 | Respostas em pt-BR, EN, ES (a interface continua em português) | seletor de idioma | idem |
| — | Melhores horários: só com histórico real (mín. 8–12 posts com métrica); senão "Dados insuficientes" | IA → Melhores horários | implementado; testado (sem dados → aviso) |

Edição antes de aplicar: o resultado fica em campo editável; "Aplicar ao Composer" substitui o texto da legenda **no formulário** (nada é salvo, publicado ou agendado até o usuário agir no Composer).

## 4. Arquivos alterados

Novos:
- `supabase/migrations/20261213000036_ai_usage.sql`
- `supabase/tests/src/ai.test.ts`
- `packages/domain/src/ai/index.ts`, `packages/domain/src/ai/ai.test.ts`
- `apps/web/lib/ai/server.ts`
- `apps/web/app/api/ai/route.ts`, `apps/web/app/api/ai/usage/route.ts`
- `apps/web/components/ai/{ai-composer-panel.tsx, ai-ui.tsx, client.ts, draft.ts}`
- `apps/web/app/w/[workspace]/ai/{page.tsx, assistant.tsx}`, `ai/plan/{page.tsx, planner.tsx}`, `ai/times/page.tsx`
- `apps/web/test-homolog/ai/{fake-groq.cjs, ai-simulated.cjs, README.md}`
- este relatório

Alterados: `packages/domain/src/index.ts`, `apps/web/lib/database.types.ts`, `apps/web/lib/nav.ts` (item "IA"),
`apps/web/app/w/[workspace]/create/quick/{page.tsx, quick-publish.tsx}`, `apps/web/package.json`, `pnpm-lock.yaml`.

## 5. Migrations

`20261213000036_ai_usage.sql` (aditiva, sem alterar tabelas existentes):
- `ai_settings` (1 linha, sem acesso de `anon`/`authenticated`): liga/desliga e limites, ajustáveis sem deploy.
- `ai_workspace_settings` (RLS: leitura viewer, escrita admin): idioma padrão, voz da marca (≤300), limites que só **reduzem** os globais.
- `ai_requests` (RLS leitura viewer; sem insert/update/delete direto; hash do token de fechamento ilegível).
- RPCs `ai_begin`, `ai_finish`, `ai_usage_summary`, `ai_posting_stats` (só `authenticated`).

| Ambiente | Aplicada? |
|---|---|
| Banco descartável de testes (CI/`test-db.sh`) | sim |
| Supabase local | sim |
| Homologação `criaflow-demo` (`oejdfucnvrsusdbjkfmm`) | **sim (12/12/2026)** — verificado: 1 linha de settings, RLS ligado, `anon` sem select/execute, hash não legível por `authenticated` |
| Produção | **não** (proibido nesta etapa) |

Reversão: `drop function public.ai_posting_stats(uuid,text), public.ai_usage_summary(uuid), public.ai_finish(uuid,text,text,text,int,int,bigint,int,text), public.ai_begin(uuid,text,text,bigint), app.ai_day_start(timestamptz), app.ai_month_start(timestamptz); drop table public.ai_requests, public.ai_workspace_settings, public.ai_settings;` (só dados de uso da IA são perdidos).

## 6. Testes

| Suíte | Resultado | Tipo |
|---|---|---|
| `pnpm typecheck` (5 pacotes) | PASS | — |
| `pnpm lint` | PASS (0 erros, 0 avisos) | — |
| `pnpm test` (domínio 170, conectores 79, scripts 3) | PASS 252/252 | unitário (inclui 17 de IA) |
| `pnpm test:db` | PASS 258/258 (+ worker 153 PASS, 5 skip pré-existentes) | integração Postgres real (inclui 15 de IA) |
| `pnpm build` | PASS (rotas `/api/ai`, `/api/ai/usage`, `/w/[workspace]/ai`, `/ai/plan`, `/ai/times`) | — |
| `pnpm test:e2e` | PASS 82, 4 skip pré-existentes | E2E sem backend (desktop + Pixel 7) |
| `test-homolog/ai/ai-simulated.cjs` | **PASS 64/64 — SIMULADO** | app real + Supabase local + provedor falso |
| Chamadas ao modelo real | **NÃO EXECUTADO — BLOQUEADO** | real |

Cobertura dos 20 itens pedidos:

| # | Item | Evidência | Real? |
|---|---|---|---|
| 1 | Legenda | sim. "IA1 legenda: 200 + texto" | não |
| 2 | Reescrita | sim. rewrite/shorten, rewrite/tone | não |
| 3 | Adaptação | sim. adapt 4 redes; domínio filtra redes não pedidas/duplicadas | não |
| 4 | Hashtags | sim. + domínio: #viral removida, duplicatas/existentes removidas | não |
| 5 | Calendário | sim. API + UI (itens exibidos; nenhuma campanha criada) | não |
| 6 | Assistente | sim. API + UI (resposta exibida) | não |
| 7 | Análise | sim. API (modelo capaz) | não |
| 8 | Idiomas | sim. EN/ES instruídos no prompt de sistema | não |
| 9 | Aplicar ao Composer | sim. desktop e mobile, texto editado chega ao campo; nenhuma publicação/campanha criada | — |
| 10 | Persistência | sim. registro ok/tokens/custo/modelo; banco sem colunas de conteúdo | — |
| 11 | Autenticação | sim. 401 sem sessão; 403 origem cruzada | — |
| 12 | Isolamento | sim. workspace alheio 403; viewer 403; testes de RLS (15) | — |
| 13 | Rate limiting | sim. 4º pedido/min → 429 + Retry-After 60 | — |
| 14 | Cotas | sim. diária usuário; mensal workspace (banco); orçamento global; chave geral | — |
| 15 | Falhas do provedor | sim. 429/500 → 503 provider_busy; saída inválida → 502; mensagens sem detalhes internos | SIMULADO |
| 16 | Timeout | sim. 504 em 25 s, registrado como timeout com custo estimado | SIMULADO |
| 17 | Concorrência | sim. 6 simultâneos/limite 2 → 2 ok, 4 busy; banco: 12 paralelos/cota 5 → exatamente 5 | — |
| 18 | Uso de tokens | sim. tokens do provedor gravados e devolvidos | SIMULADO (valores do falso) |
| 19 | Segurança de credenciais | sim. chave só no cabeçalho servidor→provedor; prompts sem e-mail/tokens/cookies; `user` = hash | — |
| 20 | UI mobile | sim. Pixel 7: painel, aplicar, 3 telas de IA sem rolagem horizontal | — |

## 7. Evidências de chamadas reais

**Nenhuma.** Bloqueio verificado em 12/12/2026:
- `api.groq.com` acessível pela rede da sessão (resposta 401 `invalid_api_key` com chave fictícia) — não há segredo injetado.
- Segredos de rede do ambiente: só Stripe, Vercel e Zernio. Variáveis do Vercel `criaflow-demo`: sem `GROQ_API_KEY`.
- A chave colada no chat **não foi usada** (credencial exposta deve ser revogada).

Roteiro quando houver chave (custo estimado do roteiro inteiro < US$ 0,05):
1. `GET /openai/v1/models` → confirmar os dois modelos;
2. 1 chamada por função (7) + EN/ES; conferir JSON válido, qualidade e tokens reais;
3. 3 pedidos simultâneos (dentro do plano gratuito);
4. preencher seções 7–9 com números reais.

## 8. Tokens por funcionalidade

Limites **enviados** ao provedor (teto, inclui o raciocínio interno dos gpt-oss; esforço de raciocínio "low"):

| Função | Modelo | Entrada estimada* | Saída máx. |
|---|---|---|---|
| Legenda | 20b | ~500–900 | 1.400 |
| Reescrita | 20b | ~500–1.300 | 1.400 |
| Adaptação | 20b | ~600–1.300 | 2.600 |
| Hashtags | 20b | ~400–1.100 | 700 |
| Calendário 7/15/30 | 120b | ~600–900 | 3.000 / 5.000 / 7.000 |
| Assistente | 20b | ~500–2.500 (histórico ≤4) | 1.600 |
| Análise | 120b | ~600–1.300 | 2.200 |

\*Estimativa por caracteres/3,5 a partir dos prompts e limites de entrada; **valores reais ainda não medidos**.

## 9. Custo por 100 e 1.000 gerações (estimativa, pior caso = saída no teto)

| Função | Pior caso por chamada | 100 | 1.000 |
|---|---|---|---|
| Legenda | US$ 0,00065 | US$ 0,07 | US$ 0,65 |
| Reescrita | US$ 0,00073 | US$ 0,07 | US$ 0,73 |
| Adaptação | US$ 0,0012 | US$ 0,12 | US$ 1,16 |
| Hashtags | US$ 0,00044 | US$ 0,04 | US$ 0,44 |
| Calendário 30 dias | US$ 0,0053 | US$ 0,53 | US$ 5,27 |
| Assistente | US$ 0,0010 | US$ 0,10 | US$ 1,02 |
| Análise | US$ 0,0020 | US$ 0,20 | US$ 1,99 |

Teto diário configurado: **US$ 2,00/dia** e **900 chamadas/dia** (o que vier primeiro) ⇒ no máximo ~US$ 60/mês, se a cobrança estiver ativa.
No plano gratuito da Groq o custo é zero, mas os limites são o gargalo (próxima seção).

## 10. Limites (padrões do Beta, ajustáveis em `ai_settings` sem deploy)

| Limite | Valor |
|---|---|
| Por usuário | 6/min · 2 simultâneos · 30/dia (erros do provedor não gastam a cota diária) |
| Por workspace | 80/dia · 800/mês (workspace pode reduzir, nunca aumentar) |
| Global | 900/dia · US$ 2,00/dia (reservas em andamento contam pela estimativa) |
| Entrada | corpo ≤16 KB; tema ≤300; texto ≤2.200; pergunta ≤1.000; histórico ≤4×1.500 |
| Tempo | 25 s (calendário 55 s); chamadas abertas >2 min viram `timeout` com custo estimado |
| Papel | editor/admin/owner usam; viewer só vê o consumo |

## 11. Falhas encontradas e corrigidas nesta etapa

1. **429/500 do provedor classificados como erro genérico (502)**: depois da nova tentativa, o SDK embrulha o erro em `RetryError`. Corrigido (desembrulha `lastError`): agora a resposta é 503 "serviço ocupado". Achado pelo teste simulado.
2. **Tela do Assistente quebrava ao exibir a resposta** ("i is not a function"): o efeito de rolagem devolvia o retorno de `scrollIntoView`, que no Chromium recente é uma Promise, e o React tentava executá-la como limpeza. Corrigido; sugestões duplicadas também deduplicadas (domínio + UI).
3. 6 violações de `react-hooks/set-state-in-effect`: idioma/rede passaram a ser estado derivado; o carregamento do uso deixou de chamar `setState` síncrono no efeito.
4. Teste de banco com configuração fora da faixa permitida (`user_concurrent` 100 → 20).

## 12. Pendências e riscos

| Risco | Severidade | Ação |
|---|---|---|
| **Sem chamada real**: qualidade, aderência ao JSON estrito, latência e tokens reais não comprovados | **Bloqueante** | chave + roteiro da seção 7 |
| Plano gratuito da Groq: 8K tokens/min por modelo. Um calendário de 30 dias pode ocupar o minuto inteiro; 2–3 usuários simultâneos já geram 429 | Alto para o Beta | medir com chave; se confirmado, plano pago com limite de gasto (decisão humana) ou reduzir saída do calendário |
| Preços cadastrados não reconferidos na página oficial | Médio | conferir antes do Beta |
| **LGPD**: textos dos usuários passam a ir para a Groq (suboperador, EUA) | Alto (jurídico) | incluir na Política de Privacidade/lista de suboperadores antes de abrir o Beta |
| Cache por instância (serverless): eficácia parcial | Baixo | aceito; o controle de custo está no banco |
| Timeout cobra custo estimado (conservador) | Baixo | intencional |
| App de homologação ainda sem o código da IA | Médio | deploy de preview após a chave |

## 13. Commit final

Ver o histórico da branch `claude/zellon-redesign` (commit "IA do Zellon: …" desta entrega) e o PR #35 (rascunho).

## 14. Link de homologação

- Banco de homologação: migration aplicada (seção 5).
- App: **não implantado com a IA** — sem `GROQ_API_KEY` no projeto Vercel a tela mostraria "IA não configurada", o que não valida nada. Implantar depois que a chave for cadastrada.

## 15. GO / NO-GO

**NO-GO para o Beta com IA** — Status **BLOQUEADO, ~75%**.

| Critério | Estado |
|---|---|
| Funcionalidades implementadas | ✅ |
| Resultados editáveis e aplicáveis | ✅ (simulado + UI real) |
| Tokens, cotas, limites, orçamento | ✅ (banco real + simulado) |
| Isolamento comprovado | ✅ |
| Testes e build | ✅ |
| Custos documentados | ⚠️ estimados, não medidos |
| Modelo real conectado e chamadas reais comprovadas | ❌ sem credencial |
| Homologação operacional | ⚠️ banco sim; app não |
| Política de privacidade (suboperador) | ❌ |

Para virar GO: (1) cadastrar a chave nova em segredos do ambiente e no Vercel `criaflow-demo`; (2) rodar o roteiro real; (3) implantar a homologação e repetir os testes ponta a ponta; (4) atualizar a política de privacidade.
