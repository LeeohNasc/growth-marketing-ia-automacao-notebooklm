# Plano — Etapa 3 (segurança): chaves do Supabase e prévias antigas · NÃO EXECUTADO

Preparado em 01/12/2026 com consultas somente leitura (Vercel, Supabase). Nada foi excluído, revogado ou
rotacionado. Passos marcados 🔒 exigem autorização específica.

## 1. Prazo das chaves legadas
- **Fato (documentação do Supabase, guia "Migrating to publishable and secret API keys", consultada em 01/12):**
  "The legacy `anon` and `service_role` keys keep working until the end of 2026."
- **Interpretação:** a descontinuação fica prevista para o **início de 2027, sem data exata publicada** nesse
  guia. 31/12/2026 **não** é tratado como prazo oficial obrigatório; é a data a partir da qual não há garantia.
- **Consequência:** migrar antes do fim de dezembro elimina o risco sem depender da data exata.

## 2. Migração de chaves — o que muda
### 2.1 Inventário de uso (código da `main` e produção, somente leitura)
| Componente | Chave hoje | Como envia | Depende da legada? | Mudança |
|---|---|---|---|---|
| `worker-tick` (Edge Function) | `SUPABASE_SERVICE_ROLE_KEY` (injetada) | supabase-js → Storage (links assinados, listar, remover) | **sim** | ler `SUPABASE_SECRET_KEYS` (JSON) com fallback |
| `delete-account` (Edge Function) | `SUPABASE_ANON_KEY` + `SUPABASE_SERVICE_ROLE_KEY` (injetadas) | supabase-js (cliente do usuário + admin) | **sim** | ler `SUPABASE_PUBLISHABLE_KEYS` / `SUPABASE_SECRET_KEYS` com fallback |
| `delete-account` — `verify_jwt: true` | valida o JWT do usuário | gateway | não (JWT do usuário, não chave de API) | manter; **revisar se migrar as chaves de assinatura de JWT** (ver 2.3) |
| `meta-data-deletion` | nenhuma | conexão ao banco | não | — |
| App na Vercel (produção) | `sb_publishable_…` | supabase-js (`apikey`) | não | — |
| Rota `/api/meta/data-deletion` | publicável | cabeçalho `apikey` | não | — |
| Cron `reelsflow-worker-tick` (`pg_net`) | nenhuma: segredo próprio no Vault (`x-worker-secret`) | — | **não** (confirmado em produção) | — |
| Cron de limpeza e vigia | nenhuma | SQL | não | — |
| `apps/worker/src/main.ts` (worker Node, não usado em produção) | variável `SUPABASE_SERVICE_ROLE_KEY` | supabase-js | só se for usado | aceitar chave secreta na mesma variável |
| `test-homolog/seed.cjs` (homologação local) | variável local | — | só local | documentar |
| App web `lib/supabase/admin.ts` | variável ausente em produção | — | não | — |

### 2.2 Regras do formato novo (documentação)
- `SUPABASE_SECRET_KEYS` e `SUPABASE_PUBLISHABLE_KEYS` são **JSON** `{nome: chave}`; a padrão é `default`.
- Chaves novas vão **só no cabeçalho `apikey`**. Não são JWT: em `Authorization: Bearer` o gateway de Edge
  Functions as rejeita (`Invalid JWT`), e `verify_jwt` só entende as legadas.
- O supabase-js aceita `sb_secret_…`/`sb_publishable_…` no `createClient` (exemplo oficial da documentação).
  **Não verificado em produção** com Storage: o teste de produção é o ponto de aprovação 🔒 B3.
- Chave secreta retorna 401 se usada em navegador (User-Agent) — irrelevante para funções.

### 2.3 Fora do escopo desta migração
Chaves de **assinatura de JWT** (migração separada). Se forem rotacionadas para assimétricas, `verify_jwt` da
`delete-account` pode quebrar: a função já valida o usuário com `auth.getUser(token)`, então o caminho seguro é
`verify_jwt: false` + validação no código — mudança separada, com teste próprio.

### 2.4 Código preparado (PR separado, não implantado)
`supabase/functions/_shared/keys.ts`: resolve a chave secreta/publicável a partir do JSON, com fallback para a
legada e registro **só da origem** (`secret_keys`/`legacy`), nunca do valor. Usado por `worker-tick` e
`delete-account`. Testes: JSON válido, nome específico, JSON inválido → fallback, ausência total → erro claro,
valor nunca aparece em logs.

### 2.5 Testes necessários
| Área | Local (automático) | Produção (🔒, após implantar) |
|---|---|---|
| Resolução de chaves | unitários do `keys.ts` | log de origem = `secret_keys` |
| Autenticação | e2e de login/sessão (já existentes) | login com sua sessão |
| Autorização | suíte de RLS (já existente) | — |
| Storage | adaptador com chave secreta contra o Supabase local | 1 link assinado de vídeo existente + listagem (só leitura) |
| Publicação | testes do worker com conector simulado | worker-tick: sinal, agendador, nenhuma falha de Storage |
| Exclusão | testes de exclusão (banco isolado) | exclusão de **conta de teste criada para isso** (autorização à parte) |
| Recuperação | reimplantar versão anterior em teste | rollback: versões atuais (`worker-tick` v6, `delete-account` v2) |

## 3. Prévias antigas — matriz
**Método (01/12, 11:51–11:55 UTC):** uma requisição só de leitura por prévia à página pública de status
(`/data-deletion/<código inexistente>`, que consulta o banco configurado na prévia), espaçadas em ~22 s, e
conferência dos logs do gateway do Supabase **de produção** no mesmo intervalo.

| Deploy | Criado | Supabase de destino (evidência) | Alias | Dependências | Ação proposta |
|---|---|---|---|---|---|
| `dpl_DGsZaDKBXWc5ygA2PwckZwRD81sd` | 21/11 14:21 | **não é produção** (sem chamada no log) | — | nenhuma | excluir |
| `dpl_5TBras1YJdZupJZWzmi5zZDHajKT` | 21/11 16:33 | não é produção | — | nenhuma | excluir |
| `dpl_G6CJ7qzoVpNpUaH689ZkyA8rSNrf` | 21/11 16:43 | não é produção | — | nenhuma | excluir |
| `dpl_9SC6ivYxcbMbsHP8xC2Qr8GZT3h6` | 21/11 16:49 | não é produção | — | nenhuma | excluir |
| `dpl_8BFBfbU4fqYS26efPLZjPv5shJkU` | 21/11 16:57 | não é produção | `reelsflow-homolog.vercel.app` | ambiente de homologação (pausado) | excluir após decidir o alias |
| `dpl_Ly71WWfLFcj97mTjm2VL2BQbpeYi` | 23/11 02:33 | **produção** (log 11:53:31) | — | nenhuma | excluir |
| `dpl_Dr4ztCodUXapsNQVgbBCoyfZ8iEH` | 23/11 05:23 | **produção** (11:53:55) | — | nenhuma | excluir |
| `dpl_5fugtaakm8zuiBYV7zf4suqR9Uyh` | 23/11 05:23 | **produção** (11:54:18) | — | nenhuma | excluir |
| `dpl_59qAj2xVfq76HkufGLf89stSKJde` | 23/11 23:28 | **produção** (11:54:40) | — | nenhuma | excluir |
| `dpl_3Gt1Fn4Qdtj52C42yQGcQCqUENtT` | 24/11 04:59 | **produção** (11:55:04) | — | citado em `HOMOLOGACAO_NAVEGACAO.md` (histórico) | excluir + nota no doc |
| `dpl_FJonTcvBEpRhbeubZzcVWDQH1NpK` | 24/11 10:42 | **produção** (11:55:27) | — | citado em `HOMOLOGACAO_NAVEGACAO.md` (histórico) | excluir + nota no doc |

- **Fato:** 6 prévias usam o projeto de produção; as 5 de 21/11 não chamaram a produção.
- **Inferência:** a chave de serviço embutida é do mesmo projeto da URL usada pela prévia (as duas são passadas
  juntas no deploy); as 5 de 21/11 apontam, provavelmente, para `reelsflow-homolog` (pausado) — o alias e a
  data reforçam, mas não foi possível consultar os logs do projeto pausado.
- Todas exigem login na Vercel (302 sem autenticação); nenhuma é acessível publicamente.
- Outras 5 prévias (24–25/11 e 21/11 05:30) têm só segredos do Stripe da prévia ou nenhum — fora desta matriz.

## 4. Ordem segura (com pontos de aprovação)
**Fase A — informação (sem impacto)**
- A1. Você confirma no painel do Stripe se as chaves da prévia são de modo teste.
- A2. Você confirma no painel do Supabase (produção → API Keys) que existe a chave secreta `default`.

**Fase B — migrar o código para as chaves novas**
- 🔒 B1. Revisar e aprovar o PR de chaves (sem implantação).
- 🔒 B2. Implantar `worker-tick` e `delete-account` com fallback (a legada continua válida → risco baixo).
- 🔒 B3. Verificar em produção: log de origem `secret_keys`, link assinado de 1 vídeo, sinal do worker por
  24 h. Rollback: reimplantar `worker-tick` v6 / `delete-account` v2.

**Fase C — remover a exposição**
- 🔒 C1. Excluir as 6 prévias que apontam para a produção (prioridade).
- 🔒 C2. Excluir as 5 de 21/11 e decidir o alias `reelsflow-homolog` (o projeto de homologação está pausado).
- C3. Nota "deploy removido em [data]" em `HOMOLOGACAO_NAVEGACAO.md`.

**Fase D — revogação**
- 🔒 D1. Na produção: com B3 concluída, **desativar as chaves legadas** (reversível no painel) — invalida a
  `service_role` embutida nas 6 prévias sem deslogar usuários. Não trocar o segredo JWT legado (desloga todos).
- 🔒 D2. Homologação (`znesaaydtvvhxszkhtpl`, pausado): desativar as legadas ao reativar, ou manter pausado /
  excluir o projeto.
- 🔒 D3. Stripe da prévia: se forem chaves de produção, rotacionar no Stripe; se de teste, opcional.

## 5. Continuidade e rollback
| Passo | Risco | Detecção | Rollback |
|---|---|---|---|
| B2 | worker sem acesso ao Storage | log `storage`/`signed url failed`, alertas, publicações seguradas | reimplantar `worker-tick` v6 |
| B2 | exclusão de conta falha | erro na tela de exclusão | reimplantar `delete-account` v2 |
| C1/C2 | perda de link histórico | — | irreversível; só prévias de teste |
| D1 | uso esquecido da legada | erros 401 nos logs do gateway | reativar as legadas no painel |

Critério de conclusão: 0 prévias com chave de serviço; funções lendo as chaves novas; legadas desativadas em
produção; worker e exclusão verificados; Stripe da prévia confirmado como teste (ou rotacionado).
