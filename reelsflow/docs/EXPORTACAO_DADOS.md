# Exportação de dados pessoais (LGPD, art. 18, V)

Em **Minha conta → Exportar meus dados**, o usuário baixa um arquivo JSON com os próprios dados
(`GET /account/export`).

## O que entra

| Parte | Conteúdo |
| --- | --- |
| `subject` | id, e-mail, data de criação e último acesso da conta |
| `profile` | nome, idioma, fuso |
| `memberships` | todos os workspaces de que participa: nome e papel |
| `own_notifications`, `own_notification_preferences` | só as do titular |
| `own_audit_entries` | ações feitas pelo titular, nos workspaces em que ele pode ler o registro (admin ou dono) |
| `owned_workspaces` | **só onde é dono**: dados do workspace, papéis da equipe (sem identificar ninguém), contas conectadas, vídeos, coleções, campanhas, publicações, links publicados, cards, modelos, automações, assinatura e uso |
| `media_download_urls` | link de download de cada vídeo **fora da lixeira e com arquivo no Storage**, válido por 24 h |

## O que nunca entra

- Tokens das redes sociais (`social_account_tokens`), estados OAuth, `token_hash` de convites e convites.
- E-mail ou id de outras pessoas: a equipe aparece só como papel e "é você ou não".
- Conteúdo de workspaces em que o titular não é dono: pertence ao dono.
- Campos internos do worker (lease, checkpoint, configuração efetiva), tentativas, filas e tabelas de operação.

A lista de tabelas e colunas é explícita (`packages/domain/src/privacy/export.ts`). Uma coluna com "token",
"secret", "password" ou "cipher" no nome faz a montagem falhar antes da consulta, salvo `token_expires_at`.

## Segurança

- A rota lê **com a sessão do usuário** (cliente com RLS), nunca com a chave de serviço.
- Sem sessão, o `proxy.ts` redireciona para `/login` antes da rota. A própria rota também responde 401
  (sem sessão) ou 503 (Auth fora do ar).
- Resposta com `cache-control: no-store, private` e `content-disposition: attachment`.
- **Limite:** 1 exportação por minuto por usuário, **por instância** do servidor. Não é um limite global; um
  limite global exige armazenamento compartilhado e fica como pendência. O custo de cada exportação é limitado
  pelo teto de 5.000 linhas por tabela, com `truncated: true` quando há mais.
- Sem migration, sem chave nova, sem serviço externo.

## Testes

| Teste | Resultado (local) |
| --- | --- |
| Unidade (`packages/domain`, 8 testes) | Nada proibido é lido; só workspaces de dono; equipe anônima; links só fora da lixeira; teto e `truncated`; erro isolado por tabela; metadados |
| E2E (desktop e mobile) | Sem sessão → redireciona para `/login`, sem anexo |
| Integração com Supabase local e RLS real (27 itens) | Ver abaixo |
| axe WCAG 2.2 AA em `/account` (1440/390/320 × claro/escuro) | 0 violações, sem rolagem lateral |

Integração: titular A, dono de 2 workspaces (601 vídeos, 286 publicações), com um usuário B na equipe.
Resultado: arquivo com 200 e nome datado; contagens iguais às do banco; nenhuma tabela com erro; nenhum
dos canários inseridos (token cifrado falso, `token_hash` falso, e-mail de convite) aparece; o e-mail e o id
de B não aparecem; a 2ª exportação seguida devolve 429. B recebe só a própria participação (editor), sem
conteúdo nem e-mail de A. O usuário B e os canários foram removidos do banco local depois.

## Limitações

- Os arquivos de vídeo vão como **links** (24 h), não dentro do arquivo: um ZIP com todos os vídeos não cabe no
  tempo de uma função da Vercel. Um ZIP assíncrono (gerado pelo worker e avisado por e-mail) é evolução futura.
- Não foi testado em produção nem em homologação; só no ambiente local.
