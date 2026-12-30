# Beta controlado V1.0 — prontidão para 5 participantes

Data: 30/12/2026. Auditoria **somente leitura** da homologação (Supabase `oejdfucnvrsusdbjkfmm`, Vercel `criaflow-demo`).
Nenhum convite enviado, nada liberado, nenhuma cobrança, nenhuma publicação. A produção não foi acessada (regra vigente),
então o estado dela **não foi verificado**.

## 1. O que já existe (reaproveitado, sem nova funcionalidade)

| Requisito | Mecanismo existente | Estado verificado hoje |
|---|---|---|
| Cadastro só por convite | `app.beta_settings.invite_only` + gatilho `on_auth_user_beta_gate` (mig 52) + mensagem no site | ✅ `invite_only = true` na homologação; 1 convite antigo em aberto |
| Limite de 5 | lista `public.beta_invites` (só service_role) | ⚠️ não há teto automático: o limite é operacional (5 linhas). Convite de **equipe** também passa pelo portão, mas o Starter tem 1 assento e recusa o convite (`limit_error('seats')`) |
| Dados próprios por participante | workspace + RLS (459/459 testes), armazenamento por `workspace_id/` | ✅ validado em rodadas anteriores (não repetido) |
| Sem cobrança real | Asaas só Sandbox na homologação; Stripe Live desligado | ✅ |
| Controle individual de IA | `ai_settings`: 8/dia por usuário, 15/dia e 800/mês por workspace, **teto global US$ 0,50/dia e US$ 5/mês** | ✅ |
| Controle individual de armazenamento | cota por workspace (`infra_storage_workspace`, beta 200 MB) + 50 MB por arquivo | ✅ (validado 27/12) |
| Controle de contas sociais | `accounts_per_platform = 1` no Starter | ✅ por workspace; ⚠️ sem teto **global** de contas Zernio |
| Monitoramento | `/admin` (MFA), satisfação/NPS/feedback/triagem (mig 69–70), `client_errors`, `beta_metrics` | ✅; consultas do beta em `scripts/ops/beta-controlado-monitor.sql` (filtra só convidados, sem e-mail/conteúdo) |
| Recursos experimentais | exportação em lote no celular com aceite; Silero experimental | ✅; nova chave `NEXT_PUBLIC_BETA_DESKTOP_ONLY=1` bloqueia a exportação em lote no celular (padrão desligado) |

## 2. Bloqueios encontrados (fatos)

| # | Bloqueio | Evidência | Efeito no beta |
|---|---|---|---|
| B1 | **Transcrição esgotada** | `transcribe_settings`: `total_seconds_used 595` de `total_seconds_cap 600`; `global_monthly_seconds 600` | Participantes não conseguem gerar legendas/cortes por transcrição (itens 5 do roteiro). Alternativa sem custo: importar SRT |
| B2 | **Armazenamento físico** | `storage_settings.driver = supabase` (Free, 1 GB); 661 MB já ocupados por dados sintéticos/teste | ~340 MB para 5 pessoas ≈ 6 vídeos de 50 MB no total |
| B3 | **E-mail de cadastro** | Último registro (27/12, `LANCAMENTO_CHECKLIST.md`): Resend com domínio não verificado (550 a terceiros) e Site URL = localhost. Correção posterior **não comprovada** | Participante não recebe a confirmação → não cria a própria conta |
| B4 | **Mistura com dados sintéticos** | Homologação tem 17 usuários e 16 workspaces de teste, nenhum marcado `is_demo` | Banco compartilhado (isolado por RLS, mas misturado); `beta_metrics` misturaria métricas — o monitor novo filtra por convite |
| B5 | **Dependência de contas pessoais do fundador** | Vercel da homologação no plano **Hobby** da conta pessoal; titularidade de Supabase, Resend, Groq e Zernio não verificada | Contraria a regra de não depender do fundador; o Hobby da Vercel é de uso pessoal/não comercial pelos termos da Vercel (**confirmar na política atual**) |
| B6 | **Zernio sem teto global** | `ZERNIO_SELF_CONNECT=true` na homologação; nenhum limite de contas no código | Cada participante pode ligar TikTok + YouTube → custo automático além das 2 grátis |
| B7 | **Aparelhos físicos** | Nenhuma validação em celular real | Fluxos avançados restritos ao computador |
| B8 | **Ambiente do beta indefinido** | Produção não pode ser alterada; homologação tem B1–B5 | Decisão do responsável |

## 3. Custos previstos (mensal, 5 participantes)

| Item | Base verificada | Mínimo | Máximo sem nova decisão | Observação |
|---|---|---|---|---|
| IA (Groq) | teto global no banco | US$ 0 | **US$ 5,00** | teto rígido `global_monthly_budget_micros` |
| Transcrição (Groq Whisper) | US$ 0,04/h (`price_micros_per_hour`) | US$ 0 | US$ 0 (esgotada) | 5 h no total ≈ US$ 0,20 — exige autorização para subir o teto |
| Zernio | zernio.com/pricing (30/12): 2 contas grátis por conta Zernio; 3–10: US$ 6/conta/mês | US$ 0 (≤ 2 contas) | **US$ 48** (10 contas: 5 × TikTok + YouTube) | conexões antigas ainda ativas na Zernio também contam; conferir no painel |
| Armazenamento | Supabase Free | US$ 0 | US$ 0 | ampliar = Supabase Pro (US$ 25/mês, preço a confirmar) ou R2 (exige cartão) |
| Vercel / Supabase / Resend | planos gratuitos atuais | US$ 0 | US$ 0 | ver B5 |
| **Total** | | **US$ 0** | **US$ 5** (sem Zernio pago) a **US$ 53** (com 10 contas Zernio) | nada disso foi contratado |

## 4. Checklist de lançamento controlado

| # | Item | Situação | Responsável |
|---|---|---|---|
| 1 | Escolher o ambiente do beta (B8) | ⛔ decisão | responsável |
| 2 | Contas de infraestrutura no nome da operação (Vercel, Supabase, Resend, Groq, Zernio) — B5 | ⛔ | responsável |
| 3 | E-mail: domínio verificado + Site URL/Redirect URLs (B3); validar 1 cadastro real de ponta a ponta | ⛔ (domínio não comprado, por regra) | responsável |
| 4 | Armazenamento suficiente sem misturar dados (B2/B4) | ⛔ decisão | responsável |
| 5 | Teto de transcrição para o beta (B1), ex.: 5 h = US$ 0,20 | ⛔ autorização | responsável |
| 6 | Zernio: teto de contas (≤ 2 grátis) ou autorização de até US$ 48/mês (B6) | ⛔ decisão | responsável |
| 7 | `NEXT_PUBLIC_BETA_DESKTOP_ONLY=1` no ambiente do beta + aviso no convite: "use o computador" | ⏳ pronto no código | eu, após 1 |
| 8 | Instagram/Facebook direto: app Meta em modo desenvolvimento só aceita testadores cadastrados (a confirmar no painel Meta) | ⛔ | responsável |
| 9 | 5 convites com `note = 'beta-controlado #n'` e validade de 30 dias | ⏳ não enviar sem autorização | responsável |
| 10 | Monitor diário (`scripts/ops/beta-controlado-monitor.sql`) e triagem de feedback no `/admin` | ✅ pronto | operação |
| 11 | Pendência financeira Asaas Sandbox (renovação/estorno) | ⏳ agendada 30/12 04:15 UTC | — |
| 12 | Termos e privacidade revisados para dados de terceiros | ⏳ revisão jurídica (já listada antes) | responsável |

## 5. Limites operacionais propostos (beta gratuito)

- 5 participantes, 1 workspace de dono cada (plano Starter), sem equipe (1 assento).
- 200 MB por workspace e 50 MB por arquivo (já em vigor); 1 conta por rede.
- IA: 8 usos/dia por pessoa, teto global US$ 5/mês. Transcrição: teto a decidir (sugestão 60 min por pessoa).
- Exportação em lote, Auto Clips e Studio: **computador**. Celular: navegação, Biblioteca, calendário e feedback.
- Publicação: só nas redes do próprio participante, após autorização final; contas simuladas para agendar sem publicar.
- Duração: 14 dias, com revisão no dia 7.

## 6. Roteiro dos participantes (computador)

1. Abrir o convite → **Criar conta** → confirmar e-mail → onboarding (nome do workspace, fuso).
2. Início → escolher objetivos (opcional).
3. Biblioteca → **Enviar** 1–2 vídeos (até 50 MB).
4. Studio ou Tela Dividida → editar texto, cor, cortes.
5. Auto Clips → gerar cortes com legendas (IA desmarcada por padrão; marcar só se quiser e vendo a cota).
6. Exportar (um projeto ou em lote, até 10) → arquivo na Biblioteca.
7. Contas → conectar a própria rede (**só quando autorizado**).
8. Publicação rápida/Calendário → preparar e agendar.
9. Plano/uso e Resultados → ver limites e métricas reais.
10. Menu da conta → **Feedback e suporte**; responder NPS quando aparecer.

Métricas: ativado (mídia + exportação), tempo até a 1ª exportação, erros (`client_errors`), abandono (sem atividade há 3 dias),
consumo (MB, IA, transcrição, contas Zernio), módulos usados (projetos por tipo) e satisfação (NPS/feedback).
Nenhuma consulta lê vídeos, textos ou e-mails dos participantes.

## 7. Riscos

| Risco | Prob. | Impacto | Mitigação |
|---|---|---|---|
| Participante não consegue criar conta (e-mail) | alta se B3 não resolvido | bloqueia o beta | resolver B3 e testar 1 cadastro real antes do convite |
| Legenda/cortes sem transcrição | certa se B1 mantido | invalida a proposta de valor | teto de 5 h (≈ US$ 0,20) ou SRT |
| Armazenamento cheio no 1º dia | alta | uploads recusados | B2 decidido antes |
| Custo Zernio inesperado | média | até US$ 48/mês | teto de contas ou autorização prévia |
| Falha no celular | desconhecida | frustração | restrição ao computador |
| Dependência do fundador (contas pessoais) | certa hoje | operacional/jurídico | B5 |
| Publicação errada em rede real | baixa | reputacional | só após autorização; contas simuladas primeiro |

## 8. Decisão

**NO-GO** para convidar participantes hoje. Motivo: B1 (transcrição esgotada), B2 (armazenamento), B3 (e-mail não comprovado),
B5 (contas pessoais) e B8 (ambiente) impedem os itens 1 e 5 do roteiro ou violam regras do próprio beta.
O produto (funcionalidades, isolamento, cotas, monitoramento) está pronto; os bloqueios são de operação e decisão.
**GO condicional** assim que os itens 1–6 do checklist forem resolvidos e 1 cadastro real de teste passar de ponta a ponta.
