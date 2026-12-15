# Beta fechado: 5 usuários (Zellon AI V4.1 RC1)

Preparado em 14/12/2026. **Nenhum usuário foi criado e nada foi ativado.** Este documento só descreve o plano. Cada passo marcado "você" depende do responsável pela conta.

## 1. Ambiente

| Item | Valor | Situação |
|---|---|---|
| App | `https://criaflow-demo.vercel.app` (projeto Vercel `criaflow-demo`) | no ar com o commit RC1 |
| Banco | Supabase de homologação `oejdfucnvrsusdbjkfmm` | 37 migrations (1–11, 15, 17, 19–42) |
| Produção | `mxeazufhstmdvpvhfjhw` | **não é usada no beta** |
| Cobrança | Sem variáveis da Stripe na Vercel `criaflow-demo` | o checkout responde "indisponível": **nenhuma cobrança é possível** |
| Publicação | Contas simuladas (`ENABLE_SIMULATED_ACCOUNTS`) | publicar não envia nada a redes reais |
| Conexão de redes reais | Função `zernio-connect` publicada; falta `ZERNIO_API_KEY` de homologação (você) | a página mostra "em configuração"; procedimento em `docs/CONEXAO_REDES_ZERNIO.md` |
| IA | Groq, chave só no ambiente Production da `criaflow-demo` | limites na §3 |

## 2. Entrada dos 5 usuários

O SMTP padrão do Supabase **só envia e-mail para membros da equipe da organização**. Por isso, sem SMTP próprio (A7), o cadastro público não chega ao usuário. Há dois caminhos:

| Caminho | Quem | Prós e contras |
|---|---|---|
| **Recomendado:** criar cada usuário no painel (*Authentication → Users → Add user → Create new user*, com *Auto Confirm User*) e enviar a senha inicial por um canal privado | você | funciona hoje; a recuperação de senha **não** funciona sem SMTP, então a troca de senha é feita por você no painel |
| Configurar SMTP próprio (A7) e deixar cada pessoa se cadastrar | você | fluxo real completo; exige domínio com SPF e DKIM |

Eu não crio contas nem envio senhas: isso exigiria a chave de serviço da homologação ou dados pessoais dos convidados.

## 3. Cotas de IA para 5 pessoas

Base: o plano atual da Groq (não confirmado no console) dá **100 pedidos por dia por modelo** e **10 por minuto**. Cada turno do assistente usa de 1 a 3 pedidos. Com isso, a conta atende cerca de **45 turnos por dia no total**.

| Ajuste em `ai_settings` (homologação) | Hoje | Beta | Motivo |
|---|---|---|---|
| `global_daily_requests` | 45 | 45 | teto da conta |
| `user_daily_requests` | 15 | **8** | 5 × 8 = 40 ≤ 45: ninguém esgota a cota dos outros |
| `workspace_daily_requests` | 30 | **15** | um workspace com 2 pessoas não passa de 15 |
| `user_per_minute` / `user_concurrent` | 4 / 1 | 4 / 1 | sem mudança |
| `global_requests_per_minute` | 8 | 8 | abaixo do RPM 10 da Groq (migration 40) |
| `global_tokens_per_minute` / `_per_day` | 7.000 / 180.000 | sem mudança | abaixo de 8K TPM e 200K TPD |

**Limitação explícita:** 8 turnos por pessoa por dia é pouco para avaliar a IA a fundo. Se o beta quiser medir a IA com uso intenso, é preciso subir o plano da Groq antes. Isso gera custo e é decisão sua.

## 4. Antes de convidar (checklist)

| # | Item | Quem | Situação |
|---|---|---|---|
| 1 | Bateria real da IA nas migrations 39 e 40 aprovada | eu | **pendente**: agendada para 15/12 02:15 UTC, quando a cota da Groq reabastece |
| 2 | `ai_settings` com os valores da §3 | eu, depois da bateria | pendente |
| 3 | Aviso de privacidade mínimo aos convidados (dados ficam na homologação; textos jurídicos ainda têm marcadores, A4) | você | pendente |
| 4 | Proteção contra senha vazada (S3) ligada na homologação | você (Supabase → Auth) | pendente; recomendada, não bloqueia |
| 5 | Criar os 5 usuários (§2) | você | pendente |
| 6 | Canal de feedback (formulário ou grupo) | você | pendente |

## 5. Acompanhamento

- Diariamente, eu leio na homologação: `ai_requests` (status, `error_code`, tokens, `requests`), erros 5xx nos logs da Vercel e uso por workspace.
- Alerta: mais de 10% de turnos com `provider_busy` ou `global_limit` em um dia significa que a cota não comporta o beta.
- Nada vai para redes sociais: as contas são simuladas.

## 6. Critérios

| Tipo | Critério |
|---|---|
| Entrada | itens 1, 2, 3 e 5 da §4 concluídos |
| Pausa imediata | qualquer vazamento entre workspaces, 5xx repetido em login/Biblioteca/Fila, ou cobrança detectada |
| Saída com sucesso | 7 dias sem P0/P1, menos de 5% de turnos de IA recusados por limite e feedback registrado dos 5 usuários |

## 7. Riscos que permanecem

- O Supabase da homologação está no plano Free: pode **pausar por inatividade** e não tem PITR. O backup isolado foi comprovado só com o banco local.
- Os dados dos convidados ficam num ambiente rotulado como homologação. Ao fim do beta, decidir se são apagados ou migrados.
- A cota da Groq é **compartilhada** com os testes de homologação: não rodar baterias reais durante o beta sem baixar as cotas dos usuários.
