# CriaFlow: auditoria e backlog técnico priorizado

Auditoria de 02/12/2026 sobre a `main` em `739f82a` (PR #9 integrado; **ainda não implantado**). Estados:
**Validada** = funciona e foi comprovada em produção; **Implementada** = código e testes, sem homologação em
produção; **Parcial**; **Ausente**; **Bloqueada** = depende de decisão ou fornecedor externo.

## Matriz de funcionalidades

| Módulo | Estado | Evidência | O que falta | Prior. | PR |
| --- | --- | --- | --- | --- | --- |
| Autenticação | Validada | Cadastro, login, recuperação de senha, revogação de sessão, limite de tempo do Auth (Etapa 2, em produção) | Reenvio do e-mail de confirmação | P0 | — |
| Onboarding | Implementada | Primeiros passos no Início (PR #9) | Escolha de plano (depende de Assinaturas); implantar o #9 | P0 | #9 |
| Exportação de dados (LGPD) | Implementada | Esta entrega | Homologar e implantar; ZIP assíncrono no futuro | P0 | este |
| Exclusão de conta | Validada | `delete-account` v3 em produção | — | — | — |
| Redes sociais: conexão | **Bloqueada** | Instagram nativo exige app Meta (não existe); TikTok e YouTube sem conector; Zernio só com conexão feita pela equipe | Confirmação comercial e técnica da Zernio para uso multi-cliente; depois, a conexão pelo próprio usuário | P0 | — |
| Redes sociais: desconexão | Implementada | PR #6 (Zernio), aberto | Revisar e integrar | P0 | #6 |
| Publicação | Parcial | Fila, idempotência, retentativa, reconciliação e alertas na `main`; **última publicação real em 25/11**, antes da v7 | Uma publicação real autorizada que confirme o caminho atual; limite para a reconciliação que dá erro | P0 | — |
| Contas simuladas em produção | Implementada | Padrão desligado (PR #9) | Implantar web, worker e migration 20 | P0 | #9 |
| Assinaturas (Stripe) | Parcial | Checkout e Billing em modo de teste só na branch `saas-platform-14055d` | Preços e limites aprovados; reaplicar na `main` (migration renumerada); webhooks idempotentes; portal; falha de pagamento | P0 | — |
| Segurança: RLS e isolamento | Implementada | 129 testes de banco; RLS em todas as tabelas | Limite de taxa global; revisão periódica | P0 | — |
| Histórico de migrations | **Divergente** | 13 versões de produção ≠ nomes dos arquivos | Reconciliar (pendência registrada) | P0 | — |
| Biblioteca | Parcial | Coleções (equivalem a pastas), lixeira com restauração, duplicatas por SHA-256, ações em lote | Tags, subpastas, busca por texto além do nome, histórico de uso | P1 | — |
| Editor de vídeo | Parcial | Card Editorial na `main`; Split Screen só na branch | Integrar o Split; cortar, proporções, legendas automáticas (custo a avaliar) | P1 | — |
| Analytics | Parcial | Métricas internas na `main`; métricas das redes só na branch `reelsflow-analytics` | Plano da Zernio com métricas; integrar a branch; CSV e PDF | P1 | — |
| Equipes | Parcial | Papéis (leitor, editor, admin, dono) e convites | Aprovação antes de publicar, comentários, histórico, relatórios por cliente | P1 | — |
| Calendário e automações | Parcial | Arrastar para reagendar, campanhas, regras automáticas | Recorrência, duplicar post, conflitos | P1 | — |
| IA | Ausente | Nenhuma integração de IA no código | Avaliar custo e demanda (AI Clips, assistente) | P2 | — |

## Sprints

| Sprint | Objetivo | Itens | Depende de | Complexidade | PRs previstos |
| --- | --- | --- | --- | --- | --- |
| S1 (atual) | Fechar as obrigações P0 sem dependência externa | Exportação de dados (esta entrega); reenvio do e-mail de confirmação; limite na reconciliação | — | Baixa a média | 3 pequenos |
| S2 | Implantar a Fase 1 com segurança | Migration 20, worker v8, web (plano já aprovado por etapas); publicação real de teste | Suas autorizações | Média | 0 (operação) |
| S3 | Cobrança em modo de teste na `main` | Reaplicar o Stripe da branch, migration renumerada, webhooks idempotentes, portal, limites por plano configuráveis | Preços e limites aprovados | Alta | 2–3 |
| S4 | Conexão de redes pelo usuário | Fluxo da Zernio para o próprio usuário conectar e reconectar | Contrato e documentação da Zernio | Alta | 1–2 |
| S5 | Produtividade | Tags e busca na biblioteca; duplicar e recorrência no calendário; aprovação simples | — | Média | 3 |
| S6 | Métricas e editor | Integrar analytics e Split das branches; CSV/PDF | Plano da Zernio com métricas | Alta | 2–3 |
| Depois | Diferenciais | IA (AI Clips, assistente) | Estudo de custo aprovado | Alta | — |

Critério comum de aceite: typecheck, lint, testes de unidade, banco, worker e E2E verdes; axe sem violações nas
telas tocadas; nenhum segredo no código; nada em produção sem autorização.
