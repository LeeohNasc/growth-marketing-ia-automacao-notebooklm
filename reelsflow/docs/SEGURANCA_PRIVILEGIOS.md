# Privilégios elevados do banco e proteção de senhas (26/12/2026)

## Funções `security definer` acessíveis pelo cliente
Revisadas só as que não verificam papel no workspace (as demais checam `app.has_role`/`auth.uid()`):
| Função | Quem chama | Proteção | Situação |
|---|---|---|---|
| `ai_begin`, `ai_finish`, `transcribe_begin`, `egress_record`, `egress_measured_record`, `provider_import_*` | servidor do app | `app.server_key_ok` (hash sha256 de chave ≥ 32 caracteres) | ok |
| `provider_import_sync` (também anon) | retorno do provedor | chave do servidor | ok; provedor desligado |
| `auth_rate_check` (anon) | login/cadastro | chaves HMAC, buckets fixos | ok |
| `billing_catalog` (anon) | página de preços | só versões ativas e preços ativos | ok (dado público) |
| `invitation_preview` (anon) | link de convite | exige o token (comparado por hash) | ok |
| `data_deletion_status` (anon) | exigência da Meta | código de confirmação | ok |
| `worker_last_seen` | painel | só um horário | ok |
| `storage_put_target` | rota de envio | editor do workspace | ok (mig 56) |

**Corrigido (mig 57, local):** funções novas criadas no esquema `public` deixavam-se executáveis por
`anon`/`authenticated`/`PUBLIC` automaticamente (privilégio padrão do Supabase + padrão global do Postgres).
Agora toda função nova precisa de `grant execute` explícito. Teste: `supabase/tests/src/storage-rate.test.ts`.
Efeito em quem escreve migrations: função usada por política RLS ou chamada pelo app → `grant execute ... to authenticated`.
Pendência conhecida (não alterada): tabelas novas em `public` também recebem privilégios padrão; a proteção é a RLS
obrigatória (checada em toda rodada: 0 tabelas públicas sem RLS).

## Proteção contra senhas vazadas
- Recurso do Supabase Auth (HaveIBeenPwned) **disponível só no plano Pro ou superior** (documentação oficial).
  Com a regra "manter Supabase Free", **não pode ser ligado agora**.
- Já preparado: o app traduz o erro `weak_password` que o Auth devolve ao recusar senha vazada (pt-BR/en/es).
- Para ligar (quando houver Pro e autorização): Authentication → Sign In / Providers → Email →
  "Prevent use of leaked passwords"; junto: tamanho mínimo 10 e exigir letras e dígitos (disponíveis no Free;
  alteração de configuração remota — pedir autorização antes, também na homologação).
- Usuários existentes continuam entrando; se a senha for fraca/vazada, recebem `WeakPasswordError` no login e
  precisam trocar.

## Avaliação dos limites da rota de envio (mig 57)
Uso legítimo medido no código: cada arquivo usa ~4–5 chamadas (criar, assinar até 100 partes por chamada, listar,
concluir) ou 2 (PUT direto + confirmar). 600/min ≈ 120 arquivos/min por usuário — folgado demais.
| Risco | Avaliação | Recomendação |
|---|---|---|
| Abuso de operações do R2 (classe A, cobradas) | 6.000/h por usuário permite ~4 milhões de chamadas/mês no pior caso; criar multipart exige mídia pré-registrada (cotas do plano), o que reduz o alcance | baixar para **120/min e 1.500/h** antes de ligar o R2 (nova migration) |
| Reuso de URL assinada de PUT (válida 15 min) | cada URL pode ser reenviada várias vezes direto ao R2, fora do limite do app; tamanho limitado pelo `content-length` assinado | reduzir validade do PUT para 5 min; acompanhar operações no painel do R2 |
| Sobrecarga do banco (Supabase Free) | 1 upsert + limpeza por chamada, 0,22 ms; ~50 usuários ativos OK; centenas de usuários no limite máximo simultâneo pesariam no Free | o limite menor acima também resolve |
| Tabela compartilhada com o limite de login | mesma limpeza incremental; buckets separados | ok |
