# Auditoria da CriaFlow V2.0 RC1 — 5 de dezembro de 2026

## A. Resumo executivo

**GO para avaliação isolada da RC1. NO-GO para produção e clientes pagantes.** A versão descartável demonstrou o núcleo Biblioteca → Studio → Composer, com renderizações reais de mídia fictícia. A fila e o Worker passaram em testes automatizados. A operação completa com os provedores externos, a recuperação de dados reais, a instalação sobre os projetos existentes e a prontidão comercial continuam dependentes de verificações próprias.

O objeto da auditoria é a [branch candidata no SHA 498fc8e17c8a](https://github.com/LeeohNasc/growth-marketing-ia-automacao-notebooklm/tree/498fc8e17c8a8ceeeb6f5a97df3667e2594272f1), com código funcional validado no [commit 59bcce6809](https://github.com/LeeohNasc/growth-marketing-ia-automacao-notebooklm/commit/59bcce680912eb64470aee46c18d8bed86a73584). O PR #32 de Conexões é uma entrega independente. Sua evidência visual e seu CI não qualificam a RC1 para OAuth real. O PR #30 e a migration 28 estão fora do corte. As verificações desta auditoria foram leitura de código, documentação e registros de CI. A execução em ambiente descartável é evidência anterior revalidada nos registros. Produção e homologação existentes não receberam alterações.

## B. Matriz funcional

| Função | Estado e evidência | Lacuna, prioridade e ação | Dependência |
|---|---|---|---|
| Cadastro, login e sessão | Sessão fictícia anterior e E2E da RC1 | P1. Confirmar convite, troca de sessão, recuperação por e-mail e revogação no ambiente de lançamento | Auth isolado com e-mail de teste |
| Visão geral | Cobertura geral E2E e interface existente | P2. Medir carregamento e conferir painel com dados vazios e representativos | Telemetria e dados descartáveis |
| Workspaces e perfis | Suíte de banco/RLS aprovada | P1. Validar matriz viewer/editor/admin/owner e isolamento via interface e Storage, incluindo usuário membro de dois espaços | Dois workspaces e quatro perfis descartáveis |
| Biblioteca de mídia | Miniatura e vídeo exportado verificados no ensaio funcional | P1. Fazer controle de tamanho, autorização de download e expiração de URLs no destino | Storage isolado |
| Studio e timeline | 12 renderizações e 41 verificações da Fase 1 | P2. Documentar limites de navegador e dispositivo com mídia representativa | Navegadores e dispositivos suportados |
| Tela Dividida | Exportação real de fixture, recuperação, miniatura na Biblioteca e disponibilidade no Composer | P1. O lock testado protege abas do mesmo navegador. A garantia entre dispositivos não foi demonstrada | Cenário isolado com duas sessões |
| Composer | Seleção de mídia exportada confirmada | P1. Completar aprovação, envio à fila e reconciliação no destino seguro | Conta de teste não produtiva |
| Calendário e agendamento | Evidência em E2E e lógica de fila | P1. Verificar fuso, reprogramação e disparo de ponta a ponta com relógio e Worker de teste | Cron e fila no mesmo ambiente |
| Fila e Worker | 135 testes do Worker, 5 ignorados, além de testes de banco | P0. Confirmar versão alvo, cron e watchdog, backlog, retries e link final no ambiente que receberá o release | Runtime isolado, telemetria, provedor autorizado |
| Status e analytics | Status modelado e Worker com reconciliação. Métricas externas atuais sem evidência suficiente | P1. Reconciliar fila, resultado, link e erro. Limitar comunicação comercial de analytics ao que for comprovado | Respostas controladas do provedor |
| Conexões (PR #32) | CI verde e revisão visual desktop e 360 px. Estados de indisponibilidade comprovados com integrações desligadas | P1. Homologar volta da autorização, reconexão, pausa, revogação, limite e isolamento com dados de teste | Provedor sandbox, disponibilidade por rede e decisão de integração |
| Instagram e Facebook | Conectores e rotas existentes. Dois casos reais anteriores para Instagram declarados no histórico | P0 para vender publicação nessas redes. Confirmar autorização, disponibilidade para contas elegíveis, publicação e reconciliação sob autorização específica | Aprovação Meta ou configuração Zernio |
| TikTok e YouTube | Integração condicional via Zernio. Habilitação e aprovação atuais sem comprovação | P1. Exibir indisponibilidade até aprovação e evidência por plataforma | Aprovação e políticas oficiais |
| Planos, checkout e portal | Fixtures de cobrança, webhook com verificação no corpo bruto e trilha de dados reconciliada em teste | P0 para cobrança. Executar Sandbox Stripe real com criação, renovação, falha, cancelamento, replay, entitlement e modo teste | Chaves de Sandbox via cofre e catálogo de teste |
| Configurações e exclusão de conta | Rotas e termos existentes. Jornada completa de exportação/eliminação sem homologação atual | P0 para coleta comercial. Completar identidade do controlador e validar direitos, retenção e exclusão em isolamento | Responsável legal e operacional |
| Banco RC1 até 27 | Ensaio descartável preservou checkout, eventos e assinaturas. Rollback e reaplicação exercitados | P0. Fechar comparação do histórico e do esquema dos dois destinos, divergências e plano de execução por projeto | Backups reais restaurados e inventário read-only |
| Backup e recuperação | Procedimento existente e inventário histórico. Restauração real sem evidência | P0. Executar backup criptografado e restore privado do banco e Storage dos dois projetos | Executor privado, destino e chave sob controle do operador |
| Preview | Preview temporário anterior e revisão visual isolada | P1. Preview persistente, auth de teste e estabilidade de quota ainda sem comprovação | Capacidade isolada, termos e quotas confirmados |
| Responsividade, tema e acessibilidade | Identidade existente. PR #32 verificado em desktop e 360 px | P2. Cobrir teclado, foco, zoom, contraste e temas nas rotas críticas | Matriz de browser e testes manuais |

### Cobertura dos 12 percursos examinados

| Percurso | Evidência disponível |
|---|---|
| Cadastro e login | Sessão descartável anterior e suíte E2E |
| Criação/troca de workspace | E2E e RLS. Perfil duplo requer sonda adicional |
| Upload e Biblioteca | Ensaio funcional de Studio e Biblioteca |
| Edição, corte, estado e retomada | Ensaio de Studio |
| Exportação normal | Renderização real com mídia fictícia |
| Tela Dividida com interrupção e reexportação | Ensaio dirigido e proteção no mesmo navegador |
| Vídeo e miniatura na Biblioteca | Ensaio dirigido |
| Mídia exportada no Composer | Ensaio dirigido |
| Agendamento, fila e calendário | Cobertura por suíte. Cron e destino efetivo pendentes |
| Retry, reconciliação e link | Worker e fixtures. Provedor atual pendente |
| OAuth e revogação | Código e UX. Autorização de conta real fora da evidência |
| Cobrança, autorização por plano e cancelamento | Fixtures e banco. Sandbox Stripe real pendente |

## C. Segurança, privacidade e continuidade

| Risco | Severidade | Código ou evidência | Impacto e tratamento | Correção |
|---|---|---|---|---|
| Recuperação de dados reais sem comprovação | Crítica operacional | `scripts/backup/backup-restore-verify.sh` e inventários anteriores | Erro de migração ou incidente pode causar perda prolongada. Restaurar dump, Auth, grants, funções/RLS e Storage em destino privado e confrontar manifests anteriores e posteriores | Aberta |
| Divergência das migrations 12/22 e histórico | Alta | Ensaio de legado e ledger sintético no run 47539820273 | DDL incompatível pode bloquear release ou alterar semântica da cobrança. Usar inventário real, diff por objeto e reconciliação não destrutiva ensaiada na cópia privada | Ensaio descartável aprovado, promoção bloqueada |
| Isolamento de tenant em cada fronteira | Alta se houver falha | RLS, Storage, catálogo/billing e rotas de workspace | A suíte de banco reduziu o risco. Exigir leitura, escrita, assinaturas de URL, OAuth e atualização de conta negados no tenant errado, bem como vínculo explícito da operação ao espaço selecionado para perfis com dupla associação | Risco residual, sem vazamento confirmado |
| Duplicação entre sessões ou inconsistência após timeout | Alta para publicação | `apps/worker/src/publishing/execute.ts`, ensaio de Studio e suíte Worker | Reenvio ou erro ambíguo pode gerar divergência. Verificar identidade persistente da tentativa, correlação de respostas e retries em ambiente de teste. Proteção do Studio entre dispositivos exige cenário próprio | Parcialmente testada |
| Duração e acesso às mídias assinadas | Alta se houver falha | Storage, URLs assinadas de publicação e Worker | Exposição por configuração frouxa ou falha de publicação se expirar durante o processamento. Verificar escopo, validade, destino e ausência dos links em logs compartilhados | Pendente de validação dirigida |
| Fraude ou divergência no billing | Alta | [Webhook da Stripe](https://github.com/LeeohNasc/growth-marketing-ia-automacao-notebooklm/blob/498fc8e17c8a8ceeeb6f5a97df3667e2594272f1/reelsflow/apps/web/app/api/billing/webhook/route.ts) e fixtures | Verificação de assinatura existe. Exercitar replay, eventos fora de ordem, erro de processamento, ambientes teste/live e consistência entre cobrança e plano | Implementada em código, Sandbox pendente |
| Transparência e dados pessoais | Alta para lançamento comercial | [Política de privacidade](https://github.com/LeeohNasc/growth-marketing-ia-automacao-notebooklm/blob/498fc8e17c8a8ceeeb6f5a97df3667e2594272f1/reelsflow/apps/web/app/privacy/page.tsx) contém identificação do controlador em aberto | Usuário pode ficar sem informação suficiente sobre o controlador e seus direitos. Publicar dados corretos e verificar retenção, solicitação de titular, incidentes e compartilhamento com operadores | Pendência documental confirmada |
| Exposição de segredos em preview | Alta se houver erro de configuração | Preview isolado anterior e configuração web/Edge | Exigir credenciais exclusivas de teste, propagação apenas das variáveis públicas previstas e ausência de segredos de produção em preview, logs ou artefatos | Sonda anterior favorável, cada destino exige validação |

A verificação da política identificou um defeito concreto de conteúdo. A correção depende da identificação verdadeira do controlador. A auditoria não atestou conformidade com a LGPD nem identificou vazamento confirmado. Referência primária: [Lei 13.709/2018](https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709.htm).

## D. Notas de maturidade

Notas de auditoria com base no que foi comprovado. Nota baixa em recuperação ou pagamentos indica baixa confiança operacional no destino da release.

| Categoria | Nota | Base |
|---|---:|---|
| Arquitetura | 8 | Web, banco, Worker e conectores com responsabilidades separadas |
| Qualidade do código | 8 | Testes significativos de domínio, banco e Worker. Cenários externos ainda descobertos |
| Funcionalidades | 8 | Studio, Biblioteca e Composer demonstrados. Escopo externo depende de prova atual |
| UX | 7 | Fluxo principal exercitado e simplificação no #32. OAuth de ponta a ponta pendente |
| UI | 8 | Redesign existente e página de Conexões verificada em duas larguras. Acessibilidade completa pendente |
| Segurança | 7 | RLS, assinatura Stripe e isolamento de teste. Validação no destino e recuperação pendentes |
| Banco | 7 | 209 testes e ensaio de legado. Histórico real ainda exige comparação final |
| Performance | 6 | Medições históricas indicam melhora, sem p95 atual sob carga representativa |
| Integrações | 6 | Adaptadores e reconciliação previstos. Aprovações e execução externa atuais pendentes |
| Infraestrutura | 6 | CI e preview descartável funcionam. Continuidade, monitoração e isolamento persistente faltam comprovar |
| Pagamentos | 6 | Checkout, verificação de webhook e fixtures. Ciclo real em Sandbox sem prova atual |
| Escalabilidade | 5 | Fila e retries existem. Capacidade, egress e custo incremental sem medição |
| Recuperação | 3 | Runbook e ensaio sintético existem. Restore dos dados reais não comprovado |
| Viabilidade comercial | 5 | Diferencial potencial em edição e publicação, mas preço, custo e capacidade por plano exigem validação |
| Prontidão para lançamento | 4 | GO para avaliação descartável. Bloqueios de continuidade, integração e cobrança impeditivos |

### Sensibilidade comercial

A proposta de valor observável é editar, exportar e preparar vídeos no mesmo fluxo. Serviços como [Buffer](https://buffer.com/pricing) oferecem agendamento por canal, inclusive uma opção gratuita. O diferencial comercial deve ser validado no fluxo de edição ligado ao agendamento, com clientes de teste, antes de projetar conversão ou suporte. Os preços e limites publicados da CriaFlow precisam estar alinhados ao catálogo efetivo e aos limites reais de conexão.

A [Zernio](https://zernio.com/pricing) foi modelada com duas contas grátis, US$ 6 por conta da 3ª à 10ª, US$ 3 da 11ª à 100ª e US$ 1 a partir da 101ª. São premissas de simulação, sujeitas à confirmação do contrato, da cobrança por equipe e de eventuais limites mínimos/adicionais. O código [connect-flow](https://github.com/LeeohNasc/growth-marketing-ia-automacao-notebooklm/blob/498fc8e17c8a8ceeeb6f5a97df3667e2594272f1/reelsflow/packages/connectors/src/zernio/connect-flow.ts) deriva o perfil externo do workspace. O modelo do provedor de uma conta da mesma plataforma por perfil precisa ser confrontado com qualquer oferta de múltiplas contas da mesma rede. Homologar a quantidade permitida em Sandbox e limitar a oferta até confirmação.

Modelo mensal hipotético. ARPU R$ 79, duas contas sociais por cliente, dólar R$ 5,50, uma assinatura por cliente, infraestrutura de referência US$ 45 (Vercel Pro + Supabase Pro), Stripe 4,69% e R$ 0,50 por cobrança no cenário conservador. Tabelas de Payments e Billing diferem na parcela fixa anunciada. Confirmar no contrato e para o método de pagamento usado. Saldo exclui impostos, mídia, suporte, egress, descontos, chargebacks e segundo ambiente pago.

| Clientes | Receita | Zernio | Custo modelado total | Saldo parcial |
|---:|---:|---:|---:|---:|
| 10 | R$ 790,00 | R$ 429,00 | R$ 718,55 | R$ 71,45 |
| 50 | R$ 3.950,00 | R$ 1.749,00 | R$ 2.206,76 | R$ 1.743,24 |
| 100 | R$ 7.900,00 | R$ 2.299,00 | R$ 2.967,01 | R$ 4.932,99 |
| 500 | R$ 39.500,00 | R$ 6.699,00 | R$ 9.049,05 | R$ 30.450,95 |
| 1.000 | R$ 79.000,00 | R$ 12.199,00 | R$ 16.651,60 | R$ 62.348,40 |

Fontes oficiais de referência: [Stripe Payments](https://stripe.com/br/pricing), [Stripe Billing](https://stripe.com/br/billing/pricing), [Vercel](https://vercel.com/pricing), [Supabase](https://supabase.com/pricing). O cenário de 10 clientes deixa R$ 7,15 por cliente antes dos custos omitidos. Cada conta adicional pode consumir parte relevante desse saldo. Aprovar preço por faixa de uso só depois de medir contas conectadas, publicações, armazenamento e suporte. Orçamento comercial e hospedagem gratuita do preview são decisões separadas.

## E. Plano de ação, implantação e rollback

| Quando | Prioridade | Trabalho e responsável | Esforço indicativo | Critério de aceite |
|---|---|---|---|---|
| Antes | P0 | Infra/DBA: backup criptografado dos dois bancos e cópia separada dos dois Storages; restaurar e verificar em destino privado | 1–2 dias após disponibilização | Evidência datada com manifesto e checksums, contagens, referências, Auth, RLS, grants, funções e resultados de amostragem; arquivos privados |
| Antes | P0 | DBA: confirmar esquema e ledger reais em leitura; repetir reconciliação sobre cópia restaurada e comparar com RC1 até 27 | 1–2 dias após backup | Diff por objeto, dados preservados, rollback e reaplicação, ordem por destino e nenhum efeito da 28 |
| Antes | P0 | Engenharia: validar fila, cron/watchdog, Worker, retry e status com isolamento e execução autorizada | 1–2 dias após ambiente | Um ciclo ponta a ponta com link/estado verificáveis e evidência de não duplicação em retries |
| Antes | P0 | Billing: ciclo completo Stripe Sandbox e confirmação de catálogo, entitlement e limites por rede | 0,5–1 dia após Sandbox | Casos positivos e negativos, assinaturas/cancelamento, replay e reconciliação |
| Antes | P0 | Operação do produto: completar privacidade, revisão operacional dos direitos, e confirmar condições comerciais dos provedores | 0,5–2 dias de execução, revisão externa variável | Identidade real publicada, responsável e procedimento operacional identificados, condições e oferta aprovadas |
| Antes | P1 | QA: executar isolamento direcionado, navegabilidade e acessibilidade principal, e homologar as redes que integrarão a oferta | 1–2 dias após ambiente | Perfil, status, erro e autorização verificáveis. Oferta restrita às redes comprovadas |
| Após | P1 | Operação: alertas de fila parada, atraso, erro de provedor e crescimento de Storage | 1–2 dias | Alertas recebidos, responsáveis e ações definidos |
| Após | P2 | Engenharia: p95, dispositivos e carga de mídia; previsão de egress e custo por cliente | 2–3 dias | Medição repetível por ambiente, com amostra e critérios publicados |
| Próxima versão | P2 | Avaliar PR #30/migration 28 em ramo próprio | Dependente do release | Aprovação independente e regressão de áudio |
| Opcional | P3 | Analytics adicionais e melhorias secundárias de UX | Sob demanda | Métricas e escopo aprovados previamente |

### Sequência condicionada à autorização de produção

1. Fixar SHA, inventário de serviços, versão anterior de Web/Worker, parâmetros, cron e responsável por cada avanço. Registrar recuperação do banco e Storage antes da janela.
2. Ensaiar na cópia privada a migração até 27, a coexistência temporária das versões, a reversão de Web/Worker e os controles de fila. Fechar identidade do controlador, catálogo e provas externas.
3. Obter autorização específica para a janela, implantar na ordem comprovada pelo ensaio e observar fila, erros, Storage, sessão e cobrança. Usar apenas operações permitidas. A release depende da comparação exata do esquema, não de inferir a sequência por numeração.
4. Se os indicadores divergirem, interromper novos envios e agendamentos pelo controle previamente ensaiado. Registrar jobs em trânsito, IDs e estados retornados. Reverter Web/Worker a versões compatíveis testadas e reconciliar antes de liberar retry. Para banco, preferir manter o schema aditivo compatível. Se houver corrupção, restaurar em novo destino privado, confrontar alterações desde o snapshot e aprovar a troca só após validação. Preservar as cópias e impedir reenvio de jobs já aceitos no provedor.

## F. Evidências

- [CI da RC1](https://github.com/LeeohNasc/growth-marketing-ia-automacao-notebooklm/actions/runs/47477287449) — build, typecheck, lint, 209 testes de banco/RLS, 135 do Worker e 5 ignorados, 82 E2E e 4 ignorados, 144 de domínio e 79 de conectores. Conferir escopo e casos ignorados nos logs antes da janela.
- [Homologação funcional descartável](https://github.com/LeeohNasc/growth-marketing-ia-automacao-notebooklm/actions/runs/47477287520) — 12 renderizações, 41 verificações e evidências visuais do ensaio nos artefatos do workflow, sujeitas à retenção do GitHub. Dados fictícios.
- [Ensaio de legado e rollback](https://github.com/LeeohNasc/growth-marketing-ia-automacao-notebooklm/actions/runs/47539820273) — upgrade da estrutura antiga até 27, transporte de checkout/eventos/assinaturas, ledger sintético de 13 versões, rollback e reaplicação.
- [PR #31](https://github.com/LeeohNasc/growth-marketing-ia-automacao-notebooklm/pull/31) — recuperação de exportações e regressões da Tela Dividida.
- [PR #32](https://github.com/LeeohNasc/growth-marketing-ia-automacao-notebooklm/pull/32) e [CI correspondente](https://github.com/LeeohNasc/growth-marketing-ia-automacao-notebooklm/actions/runs/47541282999) — UX de Conexões em branch própria. Preview temporário histórico: [Conexões no ambiente descartável](https://sb-2sixux7p95z2.vercel.run/w/avaliacao-conexoes/accounts). URL expira e não serve como preview persistente.
- [Registro de continuidade](https://github.com/LeeohNasc/growth-marketing-ia-automacao-notebooklm/blob/ed7657a/reelsflow/docs/PROJECT_STATUS.md). Inventários de Storage históricos: produção 57 objetos, 180.194.561 bytes; homologação 68 objetos, 184.068.986 bytes. Inventário comprova contagem em um momento, sem atestar backup.
- [PR #30](https://github.com/LeeohNasc/growth-marketing-ia-automacao-notebooklm/pull/30) — isolado do release. Esta auditoria atualiza somente este relatório na branch independente.

## G. Parecer definitivo

**Clientes pagantes: NO-GO.** Biblioteca, Studio, Tela Dividida e entrega do vídeo ao Composer foram demonstrados com dados fictícios em ambiente descartável. Checkout real em Sandbox, ativação por rede, publicação da RC1 e analytics externos permanecem com evidência parcial ou ausente. A possibilidade de operar nos planos atuais depende de revisar a capacidade real por rede e o custo por conta. Não há vazamento confirmado. Há risco operacional de perda durante uma alteração que a equipe ainda não consiga reverter com dados reais.

**14/12/2026 é uma data condicional.** Os trabalhos podem avançar em paralelo, mas o prazo depende de destinar um executor privado ao restore, executar a comparação do legado real, fechar as validações externas e completar a transparência comercial. Se algum P0 permanecer aberto na janela, manter a avaliação isolada e adiar a abertura paga. Para a primeira intervenção indispensável, o responsável pela infraestrutura deve disponibilizar um executor privado e um destino privado com credenciais de leitura dos dois projetos entregues por cofre, e manter consigo a chave de recuperação. O responsável legal deve fornecer a identidade real do controlador para corrigir a política. Evidências de recuperação devem registrar apenas identificadores operacionais, resultados agregados e checksums autorizados.
