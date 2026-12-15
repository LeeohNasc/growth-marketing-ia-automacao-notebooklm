# RC1 V4.1 — Segurança (A3)

Escopo: autenticação/autorização, isolamento, RLS, chaves, escalonamento, upload, custo de IA, exclusão, webhooks, logs.
Como: suíte de banco (305 testes, papéis `anon`/`authenticated` reais), advisors do Supabase (homolog), revisão das funções `security definer`, testes de abuso novos. Só contas descartáveis locais; nenhum dado real.

| Controle | Resultado | Evidência |
|---|---|---|
| Isolamento entre workspaces (RLS) | PASS | rls.test, media, studio, split, editorial, transcribe (quem é de fora não lê nada) |
| Papéis (owner/admin/editor/viewer) | PASS | teams, ai-actions, transcribe (viewer não transcreve) |
| Escalonamento de privilégio (convites, owner) | PASS | teams.test |
| Upload: tipo/tamanho/sha256, quota | PASS | media.test, billing-catalog |
| **Custo de IA — chamada direta das RPCs de cota** | **FAIL (Alta) → corrigido local (mig 44)** | ai-abuse.test (3 falham sem a 44, 5/5 com) |
| **Transcrição — gastar o teto de 600 s sem transcrever** | **FAIL (Alta, latente)** → corrigido local (mig 44) | idem; hoje **não explorável** em homolog: `enabled=false` recusa antes de contar |
| Transcrição — gravar texto falso no cache | PASS (antes: só service_role; depois da 44: sessão + chave + dono = `auth.uid()`) | transcribe.test |
| Exclusão de conta/dados | PASS (testes existentes + homolog anterior, conta B) | account-deletion, rls |
| Webhooks Stripe: assinatura, replay, idempotência | PASS | billing-stripe (ver `RC1_V4_1_STRIPE.md`) |
| Rate limit de login/cadastro (`auth_rate_check`, executável por anon) | PASS com ressalva | chaves HMAC com `AUTH_RATE_SECRET` (presente em homolog); login usa IP+e-mail, não só e-mail |
| Logs sensíveis | PASS | rotas registram só `code`/`name`; transcrição não loga áudio/texto |
| Segredos no repositório | PASS | nenhum valor em commits; Groq de teste fictício (`gsk_test_dummy…`) |

## Revisão das funções `security definer` (advisor: 63 avisos "authenticated pode executar")
O aviso é estrutural: essas funções são a API do app. O risco real só existe quando a função **confia em valor informado pelo chamador**. Revisadas:
- `ai_begin`/`ai_finish`/`transcribe_begin`/`transcribe_finish`: **confiavam** (custo, tokens, segundos) → mig 44.
- `ai_action_finish`: o usuário pode marcar a **própria** ação em execução como concluída/falha com resultado arbitrário. Afeta só o registro de auditoria do próprio usuário; o efeito real é executado por RPCs com autorização própria. **Baixa**; registrar como melhoria (mover para chave do servidor junto com a 44 numa próxima versão).
- `confirm_job_published`: confirmação manual de publicação em revisão — comportamento pretendido (editor). OK.
- `set_*_render_state`/`attach_*_render`: exigem editor + mídia do mesmo workspace, MP4, não-fonte. OK.
- `auth_rate_check` (anon): bucket `export` usa SHA-256 simples de `user.id` (sem HMAC). Quem souber o UUID de um usuário poderia esgotar o limite de exportação dele. UUIDs não são públicos → **Baixa**.

Outros avisos: **proteção contra senhas vazadas desligada** (Auth do Supabase, homolog) — recomendação: ligar antes da beta (configuração de painel; não alterada sem aprovação).

## Riscos remanescentes
- Alta (até a 44 chegar em homolog/produção): DoS de IA por usuário autenticado.
- Produção: estado de migrations desconhecido — qualquer GO para produção depende de leitura autorizada.

## Próxima ação
Aprovar aplicação da 44 em homolog + `AI_SERVER_KEY`; ligar proteção de senhas vazadas; depois, teste de recusa em homolog.
