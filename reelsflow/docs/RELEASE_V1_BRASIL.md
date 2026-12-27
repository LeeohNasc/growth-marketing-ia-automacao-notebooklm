# Zellon AI V1.0 Brasil: consolidação da versão (27/12/2026)

## Candidata a versão
- **Código:** branch `claude/zellon-estabilizacao`, commit `1c43841` (+ docs).
- **Homologação:** criaflow-demo.vercel.app → `dpl_5wd8vdg9fTJ64LF66D5EYtsyYPvC`.
- **Banco da homologação:** `oejdfucnvrsusdbjkfmm`, 58 migrations (até a 62, `split_render_lease`).
- **Produção:** não alterada. Nenhuma cobrança real, nenhum serviço contratado.

### Rollback
| Camada | Como reverter |
|---|---|
| App | promover `dpl_DW1itqR6q5trDEU7rWy21rox22Q2` (rodada 19), depois `dpl_GWvZfB6ZcFfmK1utJdewnaPTCHaG` (rodada 18) |
| Banco | `supabase/rollback/20270108_rollback_migration_62.sql` (testado; restaura md5 `55c0787a…`) |

Atenção à ordem: o app da rodada 20 chama `set_split_render_state` com `p_lease`. Se o banco for revertido, reverta o app **antes**. O contrário funciona, porque o app antigo é compatível com a função nova.

## Congelamento dos editores (vigente)
- **Editores congelados:** Editor de vídeo, Auto Clips, Card Editorial e Tela Dividida. Ficam congelados nas funcionalidades e na identidade visual do Studio 5.0 (`docs/PADRAO_STUDIO.md`).
- **Mudanças permitidas até a publicação em produção:**
  1. correção de defeito com teste de regressão;
  2. ajuste de texto;
  3. acessibilidade, sem mudança visual.
- **Fica proibido:** funcionalidade nova, redesign, mudança de token visual, mudança no motor de renderização.
- **Exceção:** só com autorização explícita do responsável.
- **Fora do escopo da V1.0:** o redesign proposto da Tela Dividida (`docs/telasplit/AUDITORIA_E_PROPOSTA.md`) e o Auto Clips 6.0.

## Aprovado (com evidência)
| Área | Evidência |
|---|---|
| 4 editores: padrão Studio 5.0, tela cheia, responsividade 5 tamanhos | rodadas 18–19, `cap.cjs` |
| Tela Dividida: salvamento confiável e recuperação | 8/8 recuperação, 12/12 salvamento |
| Tela Dividida: sem exportação duplicada; Exportar no celular | rodada 19 |
| Tela Dividida: uma exportação por projeto entre dispositivos, sem bloqueio permanente | SQL 13/13 local e homologação; 2 navegadores reais 8/8 |
| Exportação real de MP4 | H.264 1080×1920, 30 fps, AAC |
| Regressão e2e editorial | 74/0 (6 pulados) |
| Domínio | 422/422 |
| Banco limpo + RLS | 403 + 64 + 173 |
| Contas | 15 usuários, 13 workspaces; 0 sem perfil, 0 sem workspace, 0 workspaces sem dono, 0 sem assinatura |
| Isolamento | 0 tabelas sem RLS; bucket `media` privado; limite de 50 MB por arquivo; 0 arquivos acima |
| Limites individuais | 3 níveis (10–100 GB); 0 workspaces acima do limite |

## Não validado (bloqueia a liberação comercial)
| # | Pendência | Quem destrava | Por que não fiz |
|---|---|---|---|
| 1 | Pagamento Asaas Sandbox de ponta a ponta (checkout → webhook → plano → reversão) | Responsável: checkout no navegador e envio do `cus_…` | Checkout e senha só pelo usuário (regra vigente) |
| 2 | Cadastro, confirmação de e-mail e recuperação de senha | Responsável: Site URL e Redirect URL do Auth na homologação (`https://criaflow-demo.vercel.app/**`) e domínio do Resend verificado | Configuração remota de Auth e DNS exige autorização e acesso que não tenho; sem isso, os links de e-mail não apontam para a homologação |
| 3 | Cloudflare R2 real | Responsável: criar a conta e o bucket (a R2 exige meio de pagamento mesmo no plano gratuito de 10 GB) e salvar as chaves no ambiente | "Não cadastrar cartão de crédito" e "não contratar serviços"; o código está pronto (rodadas de R2) e o Supabase Storage segue como armazenamento |
| 4 | Validação dos 4 editores com login na homologação | Responsável: roteiro no navegador | Regra de não enviar credenciais |
| 5 | Publicação em produção | Autorização final do responsável | Proibido sem autorização |

## Riscos aceitos
- **Proteção contra senhas vazadas (HaveIBeenPwned) desligada:** recurso do plano pago do Supabase.
- **Funções `security definer` executáveis por usuários logados (aviso do Supabase):** intencional; cada uma checa o papel no workspace (coberto pelos testes de RLS).
- **Exportação da Tela Dividida com mais de 2 min em aba em segundo plano:** se o navegador congelar o timer, a concessão expira. O efeito máximo é uma cópia extra.

## Decisão
- **GO** para a homologação como candidata a versão.
- **NO-GO** para a liberação comercial em produção até concluir os itens 1, 2 e 5. O item 3 pode ficar para depois da liberação se o Supabase Storage (Free, 1 GB) for aceito como limite inicial. Esse limite é incompatível com planos de 10–100 GB por cliente em escala e precisa de decisão de custo.
