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
