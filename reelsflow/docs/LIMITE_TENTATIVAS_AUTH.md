# Limite de tentativas nas ações de autenticação (migration 24)

Status: implementado e testado localmente; **não aplicado em produção**.

## Problema (confirmado pela documentação do Supabase, "Auth → Rate limits → IP address forwarding")
Login, cadastro e recuperação chamam o Supabase Auth **a partir do servidor**. Por padrão o Auth limita pelo IP de quem
chama — o servidor. Para usar o IP do visitante é preciso **ligar "IP Address Forwarding"** no projeto e enviar o
cabeçalho `Sb-Forwarded-For`. Sem isso: força bruta sem limite por visitante, ou um ataque esgotando o limite de todos.

## O que o Supabase já oferece × o que este PR acrescenta
| Controle | Supabase Auth | Este PR |
|---|---|---|
| Limite por IP do visitante | sim, **se** IP forwarding ligado + `Sb-Forwarded-For` | envia `Sb-Forwarded-For` em todas as chamadas do servidor (sem efeito até ligar a opção: **configuração de produção, exige autorização**) |
| Limite de e-mails enviados | sim, soma do projeto (não por destinatário) | por destinatário (recuperação/reenvio), só com HMAC |
| Limite por identidade (IP+e-mail) no login | não | sim |
| CAPTCHA (hCaptcha/Turnstile) no cadastro, login e recuperação | sim (exige conta no provedor e chaves) | não implementado — recomendado se houver abuso |
| Limite por usuário na exportação LGPD | — | bucket `export` (5/h) |

## Solução
| Ação | Chaves | Limite |
|---|---|---|
| Login | IP + e-mail · IP | 8 / 15 min · 30 / 15 min |
| Cadastro | IP | 10 / h |
| Recuperação de senha | IP · e-mail (só com `AUTH_RATE_SECRET`) | 10 / h · 5 / h |
| Reenvio de confirmação (PR #12, integrar após o merge) | IP · e-mail (só com `AUTH_RATE_SECRET`) | 10 / h · 5 / h |
| Exportação de dados (PR #10) | usuário | 5 / h |

- Valores provisórios (ajustáveis em `app.auth_rate_policy`; cada mudança = nova migration).
- Só hashes SHA-256 de IP e e-mail chegam ao banco; janela fixa; contagem atômica (`insert … on conflict`).
- Na janela bloqueada nem a senha certa entra (impede "acertar" depois de muitos erros). Mensagem igual exista ou não a conta.
- **Falha aberta:** se a função não existir (web publicada antes da migration) ou o banco não responder, a ação segue
  (o Auth mantém os próprios limites). Registro `[auth-rate] … liberando` no log.
- IP: primeiro valor de `x-forwarded-for` (definido pela borda da Vercel).

### Proteção contra abuso do próprio limitador
- A função é executável por `anon` (produção não tem service role na Vercel), mas chamá-la direto não permite mirar
  outra pessoa: com `AUTH_RATE_SECRET` (≥ 32 caracteres, só servidor) as chaves são HMAC; sem o segredo, o app **não
  envia** a chave só-por-e-mail (recuperação/reenvio ficam só por IP). Não há bloqueio global por e-mail.
- Login: só o par IP+e-mail trava (8/15 min); o mesmo e-mail de outro IP entra. Bloqueios expiram com a janela (15 min/1 h).
- IP: primeiro valor de `x-forwarded-for` (a borda da Vercel sobrescreve o cabeçalho); validado como IP antes de usar.
  Atrás de outro proxy que não sobrescreva o cabeçalho, o IP seria forjável (o limite por par e o do Auth continuam).
- Enumeração: mesma mensagem e mesmo limite exista ou não a conta.
- Contagem de cadastro por IP pode afetar redes compartilhadas (escritórios, operadoras com CGNAT): 10/h é folgado.

## Testes
| Suíte | Resultado |
|---|---|
| `supabase/tests/src/auth-rate.test.ts` | 7/7 (limites, 30 simultâneas → exatamente 8, exportação, lista branca, formato, sem leitura da tabela, só hashes) |
| banco completo | 135/135 · worker 128 + 5 skipped |
| app local real (Supabase local) | 8ª tentativa vai ao Auth, 9ª recebe "Muitas tentativas… Aguarde 12 minutos"; senha certa bloqueada na janela; outro IP entra; sem a função, login funciona (falha aberta) |
| E2E (env de CI) | 72/72 |
| rollback | diff de schema = 0 |

Rollback: `docs/rollback/20261203000024_down.sql` (o app volta a liberar sozinho).
