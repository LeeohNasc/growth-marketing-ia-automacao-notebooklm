# Auto Clips 6.0 — Fase 0: auditoria (somente leitura)

**Data:** 27/12/2026. **Escopo autorizado:** só auditoria, sem implementação; a V1.0 comercial continua sendo a prioridade.
**Base auditada:** `claude/zellon-estabilizacao` em `e6f7064`.
**Arquivos lidos:**
- `app/w/[workspace]/create/clips/{page.tsx, auto-clips.tsx}` (≈980 linhas);
- `lib/studio/{clips-ai-client.ts, transcribe-client.ts}`;
- `app/api/studio/{clips, transcribe}/route.ts`;
- `lib/ai/clips-cache.ts`;
- `packages/domain/src/studio/clips.ts`;
- `e2e-render/autoclips.spec.ts`.

## 1. O que existe hoje
| Área | Situação atual | Onde |
|---|---|---|
| Origem do vídeo | Três opções: Biblioteca (busca, miniatura, duração, tamanho, data), envio de arquivo (limite do plano e medidor de armazenamento) e link do Drive/Dropbox/MP4 direto (importa e espera o worker analisar). YouTube só como referência, **sem download**, com instruções do YouTube Studio. | `auto-clips.tsx`, `SmartImport`, `Uploader` |
| Etapas | Indicador com 4 etapas: Vídeo → Transcrição → Momentos → Gerar cortes. Cada etapa só abre quando a anterior permite. Mostra "Próxima ação" e botão Continuar. | `Stepper` (composer-ui) |
| Transcrição | Idioma (pt/en/es); transcrição salva reaproveitada sem custo (consultada ao escolher o vídeo); consumo previsto exibido; importação SRT/VTT (até 2 MB); cancelamento. No servidor, `aiBegin` devolve `cached` quando já existe transcrição da mídia. | `transcribe/route.ts` |
| Análise | Heurística local (`findClipCandidates`, 8 a 20 sugestões conforme a duração) mais IA opcional (`CLIPS_AI_ENABLED`). A IA analisa a transcrição em janelas com sobreposição, até 2 retentativas por janela (respeita `retryAfter`) e para em caso de cota. A resposta é validada (`parseClipsResponse`: timestamps inventados ou fora da mídia são descartados) e mesclada com a heurística. Mostra uma nota com o que veio da IA e as janelas que falharam. | `clips/route.ts`, `clips-ai-client.ts` |
| Custos | Cada análise passa por `aiBegin` (cotas por workspace e por usuário, orçamento diário, plano). Pedidos iguais em até 10 min ou simultâneos reaproveitam o resultado (`clipsCache`, chave sha256 de usuário + workspace + mídia + alvo + idioma + trechos). | `lib/ai/clips-cache.ts` |
| Revisão | Lista de sugestões com título editável, rótulo editorial ("destaque forte / bom trecho / trecho regular") com aviso de que não prevê alcance (`CLIP_SCORE_DISCLAIMER`), "Ver trecho" (toca do início ao fim), ajuste de início e fim encaixado nas frases (`adjustCandidate`), enquadramento horizontal por controle deslizante, aprovar e descartar, ações em lote. | `auto-clips.tsx` |
| Exportação | Gera só os aprovados (até 10 por vez), em sequência e **no navegador** (WebCodecs, sem custo de servidor), com progresso por corte. Escolhe 1080p/720p, destino (Reels/TikTok/Shorts) e legenda com preset; usa qualidade média quando 1080p passaria de 50 MB. Cada corte vira um projeto do Studio mais um arquivo na Biblioteca (`attach_studio_render`). Ações: Baixar, **Editar no Studio** e **Publicação rápida** (`/create/quick?media=`, o "Compositor"). Nunca publica sozinho. | `auto-clips.tsx` |
| Testes | `e2e-render/autoclips.spec.ts`: transcrição → cortes → MP4 real 9:16 com legenda no trecho certo e em sincronia; a IA não aceita timestamps inventados. | |

## 2. Comparação com a referência aprovada
✅ existe · 🟡 parcial · ❌ não existe

| Requisito | Situação | Observação |
|---|---|---|
| Etapas Vídeo → Análise → Revisão → Exportação | 🟡 | O indicador existe, mas com outros nomes (Transcrição, Momentos) e sem uma etapa de revisão própria. |
| Botão "Gerar aprovados (N)" no cabeçalho | 🟡 | O botão existe no painel direito, sem o contador no topo. |
| Painel esquerdo (≈30%) com as sugestões | ❌ | Hoje o painel esquerdo é a origem do vídeo; as sugestões ficam no centro, em grade de 2 colunas. |
| Miniatura real por sugestão | ❌ | Só a miniatura do vídeo inteiro. Dá para fazer no navegador, capturando o quadro do início do corte, sem servidor. |
| Prévia 9:16 com enquadramento e legenda sincronizada | ❌ | A prévia é o player 16:9 nativo do vídeo original. Enquadramento e legenda só aparecem no MP4 final. |
| Painel "Revisar corte" (intervalo, início/fim/duração, transcrição do trecho, enquadramento, Salvar ajustes) | 🟡 | Início, fim e enquadramento existem dentro do cartão. Faltam a transcrição segmentada do trecho e um painel único sincronizado com a prévia. |
| Texto da transcrição editável por corte | ❌ | A legenda usa os segmentos como vieram. Editar antes de gerar dá para fazer no navegador (os segmentos já vão para `buildClipProject`), sem mudar o servidor. |
| Linha do tempo compacta do trecho (miniaturas, alças, cursor) | ❌ | |
| Aprovar/rejeitar individualmente | ✅ | |
| Gerar só os aprovados, com progresso individual | ✅ | |
| Salvar na Biblioteca e encaminhar ao Studio/Compositor | ✅ | |
| Não publicar sozinho | ✅ | |
| Responsividade e painéis recolhíveis no celular | 🟡 | Funciona sem rolagem horizontal, mas no celular vira uma página longa (2.442 px de altura em 390 px de largura). |
| Paleta da referência | 🟡 | Usa os tokens globais do app, não os da referência (o Studio 5.0 já tem a classe `.studio5`, que pode ser reaproveitada). |

## 3. Riscos e defeitos encontrados (sem correção nesta fase)
1. **Gerar de novo duplica cortes já prontos** (gravidade média). `generate()` processa todos os aprovados (`approved.slice(0, 10)`), sem pular os que já têm `phase === "done"`. Se a pessoa clica em gerar outra vez depois de uma falha parcial, recria projetos e arquivos na Biblioteca, o que consome armazenamento e cota de arquivos. Não gasta IA, porque a renderização é no navegador. **Correção:** só no navegador, pular os concluídos.
2. **Sugestões e aprovações se perdem ao recarregar** (média). Ficam só na memória da página. O critério "preservar cortes aprovados" não é atendido. **Alternativas:**
   - (a) salvar no navegador (localStorage) por mídia, sem banco;
   - (b) persistir no servidor, o que exige uma tabela nova e, portanto, sua aprovação.
3. **O cache da análise por IA vale só por instância do servidor e por 10 min.** Na Vercel, outra instância ou mais de 10 min significam nova chamada e nova cota. O resultado "já pago" não é durável. Hoje o impacto em custo é baixo (cotas e orçamento continuam valendo), mas uma reanálise depois de recarregar a página paga de novo. **Correção durável:** cache no banco, que exige aprovação. **Paliativo sem banco:** guardar as sugestões no navegador (item 2a).
4. **O consumo da análise por IA não aparece antes de rodar.** A transcrição mostra a previsão; a análise só mostra o resultado.
5. **Miniaturas quebradas na lista da Biblioteca no ambiente local.** Possivelmente porque os dados locais não têm arquivo de miniatura. **A verificar na homologação** antes de tratar como defeito.

## 4. O que exige sua aprovação (fora de "não alterar")
| Item | O que toca |
|---|---|
| Cache durável da análise por IA | banco (tabela nova) e API `/api/studio/clips` |
| Sugestões e aprovações salvas no servidor | banco (tabela nova com RLS) |
| Exibir consumo/créditos da análise antes de rodar | possivelmente uma RPC de estimativa |

Todo o resto da referência (layout, prévia 9:16 com enquadramento e legenda, miniaturas por corte, transcrição editável, linha do tempo compacta, contador, correção da duplicidade, persistência local) cabe **só na interface**, sem tocar Supabase, cobrança, APIs, workers ou motor.

## 5. Plano sugerido (quando a V1.0 comercial fechar)
- **Fase 1 — só interface:**
  - layout da referência;
  - etapas renomeadas;
  - painel de sugestões com miniatura real;
  - prévia 9:16 com enquadramento e legenda (desenhada no navegador com as funções que o MP4 já usa);
  - painel "Revisar corte";
  - linha do tempo compacta;
  - correção da duplicidade;
  - persistência local.
- **Fase 2 — opcional, com aprovação:** cache durável e persistência no servidor.
- **Critérios de aceite:** e2e com MP4 real (já existe e será ampliado), testes de responsividade em 5 tamanhos e regressão do Studio.

## 6. Limites desta auditoria
- **Capturas do "antes"** (app local, `/tmp/.../autoclips6/antes/`): 5 tamanhos sem vídeo selecionado e 3 com vídeo e SRT importado. O estado "com sugestões" **não foi capturado**, porque os vídeos de demonstração locais são sintéticos (≈75 KB) e mais curtos que a duração registrada; a heurística, testada direto no domínio, gera sugestões com o mesmo SRT. A lista de sugestões foi auditada pelo código.
- **Isolamento entre workspaces:** apoia-se em RLS e nas verificações de `aiBegin`. Não foi reauditado nesta fase.
