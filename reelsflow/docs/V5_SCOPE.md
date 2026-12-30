# Creative Productivity V5.0 — escopo oficial e resultado

Documento oficial da V5.0, para evitar novas ambiguidades. A auditoria prévia está em [V5_AUDIT.md](V5_AUDIT.md).
Aprovado pelo responsável (29/12/2026): **P1, P4, P6 e P7**. A validação financeira do Asaas Sandbox segue em
paralelo e não bloqueia estes recursos, que não dependem de cobrança.

## 1. Dentro do escopo

| Item | O que entrega | Onde |
|---|---|---|
| **P1 — Kit de identidade visual** | Kits por workspace (até 20): nome da marca, logotipo (imagem da Biblioteca do mesmo workspace), paleta (até 8 cores), fonte dos títulos e das legendas, estilo e cores da legenda, cor de destaque, marca-d'água (posição, tamanho, opacidade), formato padrão e margens de segurança por rede. Criar, editar, duplicar e excluir (editor ou acima; leitor só vê). | Menu Studio → **Identidade visual** (`/w/[ws]/brand`) |
| P1 — Aplicação | **Studio**: botão "Kit da marca" mostra a lista do que muda e aplica só o que for marcado (legendas, marca-d'água, textos). Entra no histórico: Ctrl+Z ou "Desfazer aplicação". **Cortes automáticos**: seletor de kit (legenda nas margens do destino de cada corte + logotipo como marca-d'água). **Edição em massa**: seletor de kit (legendas, marca-d'água e formato). | `brand-apply.tsx`, `auto-clips.tsx`, `bulk-edit.tsx` |
| P1 — Garantia | Aplicar **copia** o estilo para o projeto. Editar ou excluir o kit **não** altera projetos já criados; nenhum projeto antigo muda sozinho. | `applyBrandKit` (cópia, idempotente) |
| **P4 — Biblioteca inteligente** | Tags personalizadas com cor (até 200 por workspace, 30 por arquivo; sem duplicata por grafia: "Promoção" = "promocao"). Busca sem acento por nome, nome original, legenda padrão e tags. Filtros combinados (situação, coleção, tipo, tags com E lógico). Aplicar/remover tags em massa (até 200 arquivos por vez). | Biblioteca |
| **P6 — Reutilização de transcrições** | Ao escolher o vídeo, procura transcrição salva **do mesmo arquivo** (sha256) e **do mesmo workspace**; mostra idioma, nº de trechos, se tem tempo por palavra e data; usar não consome cota nem chama IA. Prefere a que tem tempo por palavra, depois a mais recente. Nunca substitui sozinha: só com clique (e o Studio permite desfazer). Transcrição de outra versão do arquivo é ignorada e avisada. | Studio (Legendas), Cortes automáticos, Edição em massa |
| **P7 — Atalhos** | Tela de ajuda (botão de teclado ou "?"), M = marcador, [ e ] = navegar entre cortes/marcadores, além dos existentes. Nenhum atalho age enquanto se digita (campos, áreas de texto, seletores, controles com papel ARIA de digitação) nem com um diálogo aberto. | Studio |

## 2. Fora do escopo (não implementado nesta versão)

P2 fila de exportação (aguarda validação de memória), P3 transcrição em lote, P5 recorrência de publicações.
Nada de preços, assinaturas, cotas, serviços novos ou chamadas de IA pagas. Sem merge do PR #35. Sem produção.

## 3. Banco (migration 73) e reversão

- Arquivo: `supabase/migrations/20270112000073_creative_productivity.sql`. Tabelas `brand_kits`, `media_tags`,
  `media_tag_items`; colunas `media_assets.tag_ids`, `tag_names` (mantidas por gatilho, sem escrita do usuário) e
  `search_text` (gerada); índices GIN (trigram e tags); `app.fold_text` (sem extensão nova).
- RLS: leitor lê; editor escreve; gatilhos impedem logotipo/tag de outro workspace e aplicam os limites.
- Reversão: `supabase/rollback/20270112_rollback_migration_73.sql` (uma transação). Perde só kits e tags;
  projetos, mídias e transcrições ficam. Testada localmente com 20 mil mídias (remove e reaplica sem perda).
- Homologação: aplicada em 29/12/2026; contagens antes = depois (147 mídias, 81 projetos, 10 transcrições);
  RLS ativa nas 3 tabelas, 11 políticas; nenhum alerta novo do Supabase ligado à V5.

## 4. Resultados (29/12/2026)

| Conjunto | Resultado |
|---|---|
| Domínio (tsc + vitest) | **519/519** (12 testes novos: kit, busca, reutilização) |
| Banco (Postgres 16 efêmero, migrations 1→73) | RLS **459/459** (9 novos: CRUD por papel, isolamento, logotipo de outro workspace, limites, tags sem duplicata, colunas protegidas, busca sem acento, `fold_text` = `foldText`); rotas 64 ok / 7 pulados; worker 177 ok / 10 pulados |
| Web | tsc e eslint limpos; `next build` ok |
| e2e completo (Chromium) | **121 ok, 6 pulados, 0 falhas** (V4.1: 117) — 4 novos em `creative-v5.spec.ts` |
| Homologação (`dpl_BZcHyvA2ehG2pVqAhgE4cGaAVXgE`) | criar/editar/duplicar kit sem duplicar registro; tag com duplicata por grafia recusada; tag aplicada a 1 vídeo e encontrada pela busca "promocao" (sem acento); diálogo do kit no Studio lista "Estilo das legendas" sem aplicar nada; transcrição salva oferecida ("Português · 7 trechos · tempo por palavra"); **0 chamadas de IA/transcrição; 0 erros de página**. Registros de teste (2 kits, 1 tag, 1 vínculo) removidos por ID depois; contagens voltaram ao original. |

Desempenho (local, 20 mil mídias em 2 workspaces, com RLS): busca comum 225 ms, filtro por tag 315 ms, busca rara
219 ms; listagem sem filtro (referência anterior) 213 ms. O custo dominante é a RLS por linha, que já existia.
Armazenamento: ~1 KB por mídia (colunas + índices). Local: `media_assets` 16 → 37 MB em 20 mil linhas;
homologação: 456 → 520 kB em 147 linhas. Custo: **zero** (sem IA, sem serviço novo).

## 5. Limitações conhecidas

- Cortes automáticos com kit de logotipo: o download e a decodificação do logotipo estão cobertos por código e
  pela suíte de marca-d'água existente, mas **não foi feita exportação real com kit na homologação** (geraria
  projetos no workspace do cliente). Pendente de teste com um workspace de teste próprio.
- O e2e completo rodou antes de dois ajustes pequenos (salvar/duplicar na página do kit; caixa de marca-d'água
  desmarcada quando indisponível). Depois deles: tsc, eslint, os 4 testes da V5 e a verificação na homologação.
- Edição em massa agora só usa transcrição do mesmo arquivo (antes bastava o idioma): mais seguro, mas vídeos
  reenviados com outro arquivo ficam sem legenda até transcrever de novo.
- A busca usa `ILIKE` em `search_text`; com a RLS atual o planejador prefere o índice por workspace ao trigram.
  Aceitável até ~10 mil arquivos por workspace; acima disso, revisar.
- Reutilizar transcrição não traduz (tradução usa IA): se o idioma salvo não for pt/en/es, o app avisa.
- Tags não aparecem ainda no modo lista nem no painel de detalhes do arquivo.

## 6. Reversão operacional

1. App: promover `dpl_CYgwvaH5BqFDQSz32x5KthK5rWNz` (V4.1) no projeto `criaflow-demo`.
2. Banco (só se necessário): executar o rollback da migration 73 na homologação. O app V4.1 não usa as colunas novas,
   então o passo 1 sozinho já desliga a V5 sem perda.
