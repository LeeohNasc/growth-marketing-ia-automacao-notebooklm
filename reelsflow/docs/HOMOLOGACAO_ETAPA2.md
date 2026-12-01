# Homologação e implantação — Fase 1 · Etapa 2 (01/12/2026)

**Situação:** implantada em produção (correções de autenticação e sessão). Callback da Meta adiado.

| Item | Valor |
|---|---|
| Commit | `e77ef03` (merge do PR #2 na `main`; CI `verify` aprovado) |
| Deploy novo | `dpl_C6dhxcUg9mVspynKb2FHDBDmftpS` (gru1), promovido às 04:29:18 UTC |
| Deploy anterior (rollback) | `dpl_4mNPp6iTHdztefTVQbBogRNad5kN` (`cf8e950`) — promover para reverter |
| Edge Functions | `worker-tick` v6 e `delete-account` v2 inalteradas; `meta-data-deletion` v2 nova, sem segredo |
| Banco, migrations, Worker, Zernio, Stripe | não alterados |

## Decisão sobre a Meta
- **Meta direta:** adiada por ausência de aplicativo próprio na Meta for Developers.
- **Zernio:** integração atual usada para conectar e publicar. Em produção: 1 conta Instagram via Zernio,
  1 conta de teste (`mock`), **0** tokens da Meta, **0** contas com identificador de usuário da Meta.
- **`META_APP_SECRET`:** não necessário para o funcionamento atual pela Zernio. Lido apenas pela função
  `meta-data-deletion` e pelo fluxo de login direto da Meta (`lib/meta.ts`), ambos sem uso.
- **Callback da Meta:** implementação existente e testada localmente, **não configurada nem homologada para uso
  real**. A rota pública responde 503 `not_configured` — o mesmo comportamento de antes desta etapa.
- **Antes de ativar a integração direta:** aplicativo Meta válido, segredo correspondente cadastrado na função,
  teste com assinatura inválida (400) e com assinatura legítima de usuário fictício (200, 0 contas),
  página de status e revisão da Política de Privacidade.
- Observação: durante as tentativas, a função nunca recebeu `META_APP_SECRET` com valor (503 em inícios
  limpos). Causa não determinada (nome, valor vazio ou projeto). Investigar se a integração for retomada;
  o segredo cadastrado manualmente sem aplicativo Meta não tem valor válido e pode ser removido do painel.

## Testes no build antes da promoção (sem login, sem escrita)
| Verificação | Antes (produção anterior) | Depois (build novo) |
|---|---|---|
| `remote-readonly.cjs` (7 rotas protegidas, desktop e celular, console) | — | **18/18 OK**, 0 erros de console |
| 9 seções protegidas (Biblioteca, Criar, Card Editorial, Publicação rápida, Histórico, Resultados, Contas, Notificações, Plano) | 307 → login | 307 → login |
| `/auth/indisponivel?next=/w/x/overview` | 404 (não existia) | **503**, link interno, `retry-after` |
| `next` externo (`https://…`, `//…`, `/\…`) | 404 | 503 sem URL externa no HTML |
| `/auth/session-ended` sem sessão | 404 (não existia) | 303 → `/login?notice=session-ended` |
| Cookie de sessão inválido | 2 passos até o login | 2 passos até o login (sem ciclo) |
| `POST /api/meta/data-deletion` | 503 `not_configured` | 503 `not_configured` (esperado) |
| `/privacy`, `/terms`, status de exclusão (consulta só leitura) | 200 | 200 |

Correções que exigem sessão real (revogação em outro dispositivo, Auth lento) foram comprovadas na
homologação local (`SEGURANCA_ETAPA2.md`); em produção ficam para o checklist com a sessão do responsável.

## Monitoramento após a promoção (04:29–04:44 UTC)
- 174 sondas no domínio de produção (6 rotas × 29 rodadas): **todas com o código esperado**.
  Tempos médios: `/` 436 ms, `/login` 561 ms, rotas protegidas 160–165 ms (deploy anterior: 467, 605, 187 ms).
- Logs do Supabase na janela: 0 erros (gateway, Postgres, funções).
- Logs de execução da Vercel: o fluxo da API não retornou entradas (só avisos de tempo do próprio fluxo, como
  no deploy anterior) — sem evidência de erro, mas também sem evidência positiva por esse canal.
- Worker: sinal às 04:45; agendador 20/20 desde a promoção; 0 alertas abertos ou novos.

## Dados preservados (antes 04:29 → depois 04:45)
Idênticos: 3 usuários, 2 workspaces, 23 mídias, 2 contas sociais, 0 tokens, 8 cards, 0 pedidos de exclusão,
57 objetos de armazenamento, 13 migrations, publicações `{published: 2}`, campanhas `{completed: 2}`.

## Auditoria: privacidade e exclusão de conta (código, sem conclusão jurídica)
- **A Política de Privacidade não menciona a Zernio.** Descreve a integração direta com a Meta (permissões,
  tokens criptografados, seção 7 "Exclusão solicitada pela Meta") que não está em uso.
- Pendências já marcadas no próprio texto: controlador, encarregado (DPO), lista de suboperadores, contato e
  prazos de retenção "a definir/validar".
- **Exclusão de conta:** `delete-account` remove o usuário do Auth; as tabelas ligadas ao usuário são apagadas
  em cascata ou têm a referência anulada.
  1. ~~Workspaces de membro único podem ficar órfãos~~ — **corrigido após teste (01/12):** a avaliação inicial
     estava errada. O gatilho `workspace_members_cleanup_empty` apaga o workspace quando sai o último membro, e
     os arquivos entram na fila `storage_gc`, processada pelo worker a cada ciclo. Comprovado em banco isolado;
     em produção há 0 workspaces sem membros e 0 limpezas pendentes. Detalhes na auditoria de exclusão.
  2. Não há chamada à Zernio para desconectar a conta social ao excluir a conta ou o workspace (confirmado).
- Recomendação: revisar a política (incluir a Zernio como operadora, retirar ou condicionar o texto da Meta
  direta) e testar a exclusão de conta ponta a ponta antes da operação comercial; validação jurídica externa.

## Checklist com a sessão do responsável (pendente)
Login e logout; duas abas (sair em uma → a outra vai ao login); Início, Criar, Calendário, Resultados,
Configurações; Biblioteca (abrir, buscar); Card Editorial ("escolher da Biblioteca" carrega o vídeo);
Publicação rápida (abrir e revisar, **sem agendar**).

## Pendências
- Checklist acima, com a sua sessão.
- Política de Privacidade e exclusão de conta (auditoria acima).
- Função `meta-data-deletion` sem segredo (inofensiva, 503) — manter ou remover por decisão sua;
  remover o `META_APP_SECRET` sem valor válido do painel.
- Projeto de produção chamado `reelsflow-dev` (risco operacional de confusão; renomear é só cosmético).
- Já registradas: 11 prévias antigas com chave de serviço; rotação de credenciais; confirmar se a chave
  Stripe da prévia é de teste; Etapa 3.
