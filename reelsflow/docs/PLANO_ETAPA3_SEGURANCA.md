# Plano — Etapa 3 (segurança): prévias antigas e rotação de credenciais · NÃO EXECUTADO

Preparado em 01/12/2026 com consultas somente leitura (Vercel e Supabase). Nada foi excluído ou rotacionado.
Cada passo marcado 🔒 exige autorização específica.

## 1. Inventário (fatos)
**Vercel — variáveis do projeto (nomes, sem valores)**
- Produção, prévia e desenvolvimento: só públicas (`NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_SUPABASE_URL`,
  `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`).
- Só prévia: `STRIPE_SECRET_KEY` e `STRIPE_WEBHOOK_SECRET` (sensíveis) + preços/portal do Stripe.
- A produção **não** tem chave de serviço do Supabase nem segredos do Stripe.

**Vercel — 16 deploys de prévia** (todos via CLI; proteção do projeto: `all_except_custom_domains`; sem login
na Vercel todos respondem 302 para a autenticação).
- **11 com `SUPABASE_SERVICE_ROLE_KEY` embutida** (passada no deploy):

| Deploy | Data | Observação |
|---|---|---|
| `dpl_DGsZaDKBXWc5ygA2PwckZwRD81sd` | 21/11 14:21 | |
| `dpl_5TBras1YJdZupJZWzmi5zZDHajKT` | 21/11 16:33 | |
| `dpl_G6CJ7qzoVpNpUaH689ZkyA8rSNrf` | 21/11 16:43 | |
| `dpl_9SC6ivYxcbMbsHP8xC2Qr8GZT3h6` | 21/11 16:49 | |
| `dpl_8BFBfbU4fqYS26efPLZjPv5shJkU` | 21/11 16:57 | **tem o alias `reelsflow-homolog.vercel.app`** |
| `dpl_Ly71WWfLFcj97mTjm2VL2BQbpeYi` | 23/11 02:33 | |
| `dpl_Dr4ztCodUXapsNQVgbBCoyfZ8iEH` | 23/11 05:23 | |
| `dpl_5fugtaakm8zuiBYV7zf4suqR9Uyh` | 23/11 05:23 | |
| `dpl_59qAj2xVfq76HkufGLf89stSKJde` | 23/11 23:28 | |
| `dpl_3Gt1Fn4Qdtj52C42yQGcQCqUENtT` | 24/11 04:59 | citado em `docs/HOMOLOGACAO_NAVEGACAO.md` (só registro histórico) |
| `dpl_FJonTcvBEpRhbeubZzcVWDQH1NpK` | 24/11 10:42 | citado em `docs/HOMOLOGACAO_NAVEGACAO.md` (só registro histórico) |

- 4 prévias mais recentes (24–25/11) têm só os segredos do Stripe da prévia; 1 (21/11 05:30) não tem segredos.

**Não confirmado:** a qual projeto Supabase cada chave embutida pertence (produção `mxeazufhstmdvpvhfjhw` ou
homologação `znesaaydtvvhxszkhtpl`, pausado). As páginas públicas das prévias não expõem a URL do projeto. O
alias `reelsflow-homolog` sugere que as prévias de 21/11 usavam a homologação (hipótese). **Tratar todas como
chave de produção até prova em contrário.**

**Dependências da chave de serviço de produção (código da `main`)**
| Onde | Como obtém | Efeito de rotacionar |
|---|---|---|
| `worker-tick` (Edge Function) | `SUPABASE_SERVICE_ROLE_KEY` injetada pela plataforma | Storage (links e limpeza); a plataforma injeta o valor atual |
| `delete-account` (Edge Function) | `SUPABASE_SERVICE_ROLE_KEY` e `SUPABASE_ANON_KEY` injetadas | idem |
| App na Vercel (produção) | não usa (`createAdminClient` retorna nulo sem a variável) | nenhum |
| Worker Node (`apps/worker/src/main.ts`) e scripts locais | variável de ambiente local | atualizar onde forem usados |

**Achado de prazo (fato da documentação do Supabase consultada em 01/12):** as chaves legadas `anon` e
`service_role` "continuam funcionando até o fim de 2026". As duas funções acima leem **as variáveis legadas**.
Se a desativação ocorrer como anunciado, o worker deixa de acessar o Storage e a exclusão de conta deixa de
funcionar. **Verificar o cronograma oficial e migrar antes de dezembro terminar** — este é o item mais urgente.

## 2. Plano em ordem
**Fase A — sem impacto (somente leitura / decisão)**
1. Você confirma no painel do Stripe se as chaves da prévia são de **modo teste** (`sk_test_`/`whsec_` do
   endpoint de teste). Eu não leio os valores.
2. Confirmar o projeto das chaves embutidas: no painel do Supabase de produção, em API Keys/Logs, verificar
   uso da `service_role` por origens das prévias (ou aceitar a hipótese pessimista).

**Fase B — migrar as funções para as chaves novas 🔒 (mudança no worker; requer autorização)**
3. `worker-tick` e `delete-account`: ler `SUPABASE_SECRET_KEYS` / `SUPABASE_PUBLISHABLE_KEYS` (JSON, chave
   `default`) com fallback para as legadas durante a transição. Testes locais + reimplantação com o mesmo
   procedimento das versões anteriores (rollback: versão atual de cada função).
4. Monitorar 24 h: sinal do worker, agendador, links de vídeo, limpeza de Storage, uma exclusão de conta de
   teste em banco isolado.

**Fase C — remover a exposição 🔒**
5. Excluir as 11 prévias com chave de serviço (nenhuma tem alias, exceto `dpl_8BFBfb…`, cujo alias
   `reelsflow-homolog.vercel.app` deixa de responder — o ambiente de homologação está pausado). As citações em
   `HOMOLOGACAO_NAVEGACAO.md` são histórico; acrescentar nota "deploy removido em [data]".
6. Opcional: excluir também as 4 prévias com segredos do Stripe, se não forem mais usadas.

**Fase D — rotação 🔒**
7. Com as funções já nas chaves novas: **desativar as chaves legadas** (reversível pelo painel, segundo a
   documentação) — isso invalida a `service_role` antiga embutida nas prévias, sem deslogar usuários.
   Alternativa a evitar: trocar o segredo JWT legado (desloga todos os usuários).
8. Se as chaves do Stripe da prévia forem de **produção**: rotacioná-las no Stripe e atualizar a Vercel
   (prévia). Se forem de teste: rotação opcional.
9. Registrar a rotação (data, o que foi desativado, verificações).

## 3. Riscos e rollback
| Passo | Risco | Rollback |
|---|---|---|
| B (funções) | worker sem acesso ao Storage | reimplantar a versão anterior (v6 / v2) |
| C (excluir prévias) | perda de referência histórica | irreversível — só links de teste; documentação preservada |
| D (desativar legadas) | algum uso esquecido da chave legada para de funcionar | reativar no painel |

## 4. Critérios de conclusão
0 prévias com chave de serviço; funções nas chaves novas; chaves legadas desativadas; worker e exclusão de conta
verificados; Stripe da prévia confirmado como teste (ou rotacionado).
