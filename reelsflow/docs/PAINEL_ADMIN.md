# Painel de supervisão da plataforma (`/admin`), somente leitura

## O que é
Visão agregada da operação para o fundador. Cobre:
- saúde operacional e alertas;
- clientes e assinaturas: MRR e receita, com teste separado de real;
- publicações e filas;
- contas conectadas;
- armazenamento;
- integrações, rotinas e worker;
- custos variáveis reais (IA e transcrição);
- segurança.

### Versão 2.0: quatro áreas
| Área | Rota | Fonte |
|---|---|---|
| Visão geral | `/admin` | `platform_admin_overview()` + `platform_admin_details(7)` |
| Publicações | `/admin/publicacoes?periodo=1\|7\|30` | as duas funções (período no banco) |
| Clientes e contas | `/admin/clientes` | as duas funções (30 dias) |
| Infraestrutura e custos | `/admin/infraestrutura` | as duas funções + variáveis de sistema da Vercel (sem chamada externa) |

A porta fica no `layout.tsx`: `platform_admin_gate()` decide **antes** de enviar o menu. Quem não é administrador recebe 404, e o administrador sem segundo fator vê só a tela do código. Cada função revalida papel + aal2 no banco.

Regras de exibição:
- a situação geral é o **pior** indicador, e fica cinza quando falta dado; a ausência de alertas abertos não basta para "Operacional";
- a assinatura só conta como **paga confirmada** com preço oficial `livemode = true`; sandbox, manual e sem preço contam como teste;
- métrica sem integração aparece como **"Não disponível"**, nunca como zero: custos fixos, consumo faturado de Supabase e Vercel, região;
- o armazenamento registrado no banco e o teto de proteção da operação ficam separados do volume faturado pelo fornecedor.

O painel **não executa ações**. Ele não altera contas, publicações, assinaturas, preços, planos nem limites. A operação dos clientes não depende dele: cadastro, contratação, conexão, processamento e publicação seguem automáticos.

## Segurança
| Garantia | Como é feita | Prova |
|---|---|---|
| Acesso só para administradores, validado no backend | `public.platform_admin_overview()` (SECURITY DEFINER) verifica `app.is_platform_admin()` a cada chamada. Exige que o usuário não tenha papel revogado, tenha e-mail confirmado e não esteja banido nem excluído. A página só renderiza o que a função devolve. | testes `platform-admin.test.ts`; na homologação, cliente → 404 e anônimo → login |
| Ninguém descobre quem é administrador | `app.platform_admins` e o log de acesso ficam sem permissão para `anon` e `authenticated`. Anônimo, cliente comum e administrador revogado recebem a mesma resposta. | testes e homologação: 42501 em select, insert e autoconcessão |
| Sem segredos | Só agregados. Nunca devolve tokens, e-mails, IDs, caminhos de arquivo, legendas ou conteúdo. O único texto livre é o nome do workspace, e só entre os 10 maiores consumidores e nos alertas. | teste de marcadores secretos; varredura do JSON e do HTML real: 0 e-mails, 0 UUIDs, 0 tokens |
| Um único administrador | Índice único parcial em `app.platform_admins`: um segundo administrador ativo é recusado pelo banco (mig 67). | teste dedicado (23505) |
| MFA obrigatório | `app.is_platform_admin()` exige o claim `aal = aal2` no JWT assinado pelo Supabase Auth, ou seja, TOTP verificado na sessão. Login só com senha (aal1) vê apenas a tela do código. | testes; ensaio real na homologação: cadastro do fator, código errado recusado, nova sessão pedindo o código |
| Sem autoconcessão | Sem permissão de escrita para clientes. Um gatilho recusa insert, update ou delete vindo de qualquer sessão de usuário final, inclusive por funções privilegiadas. | teste dedicado (42501 nas três operações) |
| Auditoria | `app.platform_admin_audit` (append-only, invisível para clientes) registra grant, revoke, reactivate, update e delete, com papel e sessão do banco. Os acessos ao painel ficam em `platform_admin_access_log`. | teste; homologação: ciclo completo registrado |
| Somente leitura | A única escrita é a auditoria em `app.platform_admin_access_log`. | teste com md5 das tabelas de clientes antes e depois: idênticas |
| Demonstrações fora das métricas | CTE `real_ws` (`not is_demo`) | teste dedicado |

## Conceder acesso ao fundador (operador, no SQL Editor do Supabase)
O acesso nunca é concedido pelo app. Para conceder:

1. Descubra o `id` do seu usuário em Authentication → Users.
2. Execute:
```sql
insert into app.platform_admins (user_id, granted_by, note) values ('<seu-user-id>', 'operador', 'fundador');
```

Para revogar:
```sql
update app.platform_admins set revoked_at = now() where user_id = '<id>';
```

A conta precisa ter o e-mail confirmado. Se já houver um administrador ativo, a concessão falha: revogue o atual antes. No primeiro acesso a `/admin`, a página pede o cadastro de um aplicativo autenticador (Google Authenticator, 1Password, Authy etc.). Depois disso, cada nova sessão pede o código.

**Perda do autenticador:** o operador remove o fator no Supabase (Authentication → Users → usuário → MFA) e o fundador cadastra de novo no próximo acesso.

**Troca de IP durante a verificação:** o Supabase exige o mesmo IP no desafio e na verificação. A tela tenta de novo uma vez sozinha; se persistir, mostra uma mensagem própria. Ocorre em redes móveis instáveis.

## Indicadores de saúde
Os limiares ficam em `apps/web/app/admin/overview.ts`.

| Indicador | OK | Atenção | Crítico |
|---|---|---|---|
| Worker | último sinal há até 5 min | até 15 min | mais de 15 min ou sem sinal |
| Fila | 0 atrasadas | atrasadas há até 30 min | atrasadas há mais de 30 min |
| Envios em andamento | 0 parados | 1 ou mais sem progresso há 30 min | — |
| Falhas definitivas (24 h) | 0 | 1 a 4 | 5 ou mais |
| Rotinas pg_cron | 0 falhas | falhas, ou sem histórico | — |
| Zernio | verificada há até 30 min, sem contas para reconectar | contas para reconectar | sem verificação há mais de 30 min |
| Cobrança | — | eventos com falha ou inadimplência | eventos presos há mais de 30 min |
| Alertas | nenhum aberto | algum aberto | algum crítico |

**Atrasadas** segue o mesmo critério de elegibilidade do worker (`scheduler.ts`): conta ativa e não pausada, fila ligada, campanha ausente ou ativa (mig 66). Publicações bloqueadas por decisão do cliente aparecem em "Aguardando o cliente", com o motivo, e não contam como pane.

Os alertas automáticos vêm de `ops_alerts`. Eles são abertos e resolvidos sozinhos pelas rotinas `zellon-ops-health` e watchdog, sem ação do fundador.

## Desempenho medido
| Base | Tempo da função |
|---|---|
| Homologação real (14 workspaces) | 66 ms |
| Sintética, 10.000 clientes (200 mil arquivos, 300 mil publicações, 20 mil contas) | mediana ~0,8 s; amostras de 0,6 a 1,5 s |

`platform_admin_details` (68), 10.000 clientes: 0,31–0,43 s nos três períodos; homologação real: 40 ms. A primeira versão levava 2–6,5 s: subconsultas por dia e uma chamada de `workspace_limits` por workspace. Ela foi reescrita com uma passada só e a cota calculada em lote, e há um teste que garante o mesmo resultado de `workspace_limits`.

O JIT do Postgres custava ~2,4 s por chamada. A função usa `jit = off` (3,0 s → 0,5 s na versão 65).

O resultado é sintético. Com dezenas de milhares de clientes, avaliar um cache de 1 minuto ou tabelas de resumo.

## Migrations e reversão
- **65** `platform_admin_panel`: tabelas `app.platform_admins` e `app.platform_admin_access_log`, e as funções.
  - Rollback: `drop function public.platform_admin_overview(); drop function app.is_platform_admin(); drop table app.platform_admin_access_log; drop table app.platform_admins;`
- **66** `platform_admin_overdue_eligibility`: só redefine a função.
  - Rollback: reaplicar o bloco da função da 65.
- **67** `platform_admin_hardening`: administrador único, MFA (aal2), gatilho contra autoconcessão, auditoria e `platform_admin_gate()`.
  - Rollback: está no cabeçalho do arquivo.

- **68** `platform_admin_details`: nova função de leitura com os detalhes por área. Na homologação foi aplicada em duas etapas (`platform_admin_details` e `platform_admin_details_left_join`, que corrige a contagem de publicações de contas removidas). O arquivo traz a versão final.
  - Rollback: `drop function public.platform_admin_details(integer);`

As quatro foram aplicadas na homologação (`oejdfucnvrsusdbjkfmm`) em 28/12/2026. Não foram aplicadas em produção.

## Limitações conhecidas
- **Custos fixos de infraestrutura** (Supabase, Vercel, Zernio, domínio) não estão no banco. O painel não os mostra para não exibir números estimados como se fossem reais.
- **MRR** vem do preço oficial vinculado à assinatura. Assinaturas sem preço vinculado, como as manuais da homologação, aparecem nas contagens, mas não no MRR.
- **Atualização** acontece a cada visita. Não há atualização automática em tempo real.

## V3.0 — CEO Dashboard (centro de comando do fundador)

Modelo híbrido: indicadores continuam somente leitura; ações administrativas passam por funções específicas
no banco (`security definer`), nunca pela service role no navegador.

| Módulo | Rota | Fonte |
|---|---|---|
| Visão geral | `/admin` | overview + details + v3 (indicadores executivos) |
| Gestão de clientes | `/admin/clientes` | ciclo de vida, workspaces e contas (sem credenciais nem nomes de perfil) |
| Financeiro | `/admin/financeiro` | Asaas real × sandbox, custos variáveis medidos, custos fixos registrados |
| Publicações e automações | `/admin/publicacoes` | operação + **pausa de emergência** (workspace, conta, integração) |
| Infraestrutura | `/admin/infraestrutura` | consumo × tetos com limites de alerta configuráveis (70/85/95) |
| Satisfação e feedbacks | `/admin/satisfacao` | estrelas (1–5), NPS separado (0–10), feedback/suporte, triagem |
| Segurança e LGPD | `/admin/seguranca` | administradores, ações auditadas, inventário LGPD |
| Configurações administrativas | `/admin/configuracoes` | limites de alerta, custos fixos, pausas ativas |

### Regras das ações (mig 70)
- Porta da 67 (fundador único ativo + aal2) em todas.
- Ações sensíveis (pausar/retomar) exigem segundo fator verificado há ≤ 15 min (claim `amr` do JWT); a tela
  pede o código em linha e reenvia.
- Justificativa obrigatória; confirmação digitada (`PAUSAR` / `RETOMAR`).
- `app.admin_actions`: responsável, data, alvo, justificativa, estado antes e depois (sem segredos).
- Pausa reaproveita `workspaces.queue_paused` / `social_accounts.paused` (o worker v10 não muda). O gatilho
  `app.guard_admin_hold` impede o cliente de retirar a pausa. A retomada restaura só o que a pausa pausou;
  publicações vencidas vão para revisão (regra existente), sem rajada nem duplicidade.
- Triagem (`app.feedback_triage`) classifica sem alterar o texto do cliente.
- O painel nunca publica, edita, cancela ou abre conteúdos dos clientes.

### Satisfação nativa (mig 69)
- `product_ratings` e `nps_responses`: RLS (cada usuário só vê o que enviou), sem update/delete, anti-spam
  (1 avaliação/20 h, sem duplicata em 30 dias; 1 NPS/30 dias), texto puro (exibido escapado).
- Menu da conta → "Avaliar a Zellon AI" (permanente). Convite ocasional: só após uso real, no máximo a cada
  14 dias, nunca em telas de edição/exportação/publicação, com "Depois" (7 dias) e "Não quero" (30 dias; após
  3 recusas, 180 dias).

### Ainda não habilitado (etapa própria, com autorização)
Versões de planos, preços novos, cupons e promoções; suspensão de login; modo de manutenção; feature flags;
gestão de solicitações de privacidade (LGPD); CAC/LTV/previsão (sem base de dados).

### Desempenho
`platform_admin_v3` com 10 mil workspaces, 300 mil publicações e 8 mil avaliações: ~0,3 s (cache quente).

### Rollback
Ver os cabeçalhos de `20270111000069_product_satisfaction.sql` e `20270111000070_admin_governance.sql`.
Antes de remover a 70, encerrar as pausas ativas (`admin_hold_release`) para não deixar contas pausadas.
