# Tela Dividida: auditoria, proposta e protótipo

**Data:** 27/12/2026. **Escopo autorizado:** auditoria, planejamento, documentação e protótipo isolado.
**Código da aplicação:** não alterado. Nada de banco, API, cobrança, cotas, IA ou produção. Nenhum crédito de IA consumido. Nenhuma credencial enviada.
**Base auditada:** `claude/zellon-estabilizacao` em `b24500c`, a mesma versão publicada na homologação.

## 0. Método, evidências e limites
| Fonte | O que foi feito |
|---|---|
| Código | Leitura completa de `create/split/[id]/{page,editor}.tsx` (≈1.020 linhas), `lib/split/render.ts`, `packages/domain/src/split/layout.ts`, migration `20261204000025_split_projects.sql` (RLS, gatilhos, RPCs) e `e2e-render/split.spec.ts`. |
| App local | Login automatizado na conta local de teste, com capturas das 5 abas, do projeto vazio e de 1366, tablet e celular (`capturas/`). Medições por script. |
| Testes reais | e2e `split.spec.ts` com arquivo MP4 final real: 7 testes cobrindo 50/50, 60/40, troca, legendas, durações diferentes, áudio, mistura e origens inválidas. Fazem parte dos 74 aprovados da rodada 18. |
| Teste de perda de dados | Script local: alterar o nome e recarregar ou fechar a aba 150 ms depois (resultado na seção 3). |

**Limites desta auditoria:**
- **Homologação.** Não foi testada com login, porque a regra de não enviar credenciais continua valendo.
- **Mídias de teste.** As do ambiente local são sintéticas, com barras e cores, e não pessoas.
- **"Antes e depois".** As capturas não usam as mesmas mídias. O "antes" usa as mídias sintéticas locais. O protótipo usa recortes das imagens de referência enviadas pelo proprietário, como mídia de exemplo.
- **Referências internacionais (seção 4).** São princípios gerais de usabilidade, conhecidos publicamente. **Não foram verificados nas versões atuais desses aplicativos.**
- **Skills.** As skills citadas no pedido (Ultimate UX Design 4.0 e Ultimate Software Engineering) **não existem nesta sessão** e não foram usadas. O trabalho seguiu `docs/PADRAO_STUDIO.md` e os componentes do Editor de vídeo.

**Paleta confirmada no código** (`app/globals.css`, `.zellon-editor` e `.studio5`), com as cores medidas na tela iguais nos 4 editores (rodada 18):

| Uso | Cor |
|---|---|
| Fundo | `#0d101b` |
| Painéis | `#161927` |
| Superfícies | `#202333` |
| Primária | `#7857ed` |
| Bordas | `#30344a` |
| Texto secundário | `#a6abc1` |
| Texto | `#f1f2f7` |

## 1. Diagnóstico: o que existe hoje
| Área | Existe hoje | Evidência |
|---|---|---|
| Arquitetura da tela | Tela cheia, cabeçalho compartilhado (`EditorHeader`), prévia à esquerda, painel de 340 a 560 px com alça de redimensionar e 5 abas (Fontes, Enquadramento, Trechos, Áudio, Legendas), bloco "Gerar vídeo final" fixo no rodapé do painel. | `editor.tsx`, capturas `aba-*.png` |
| Biblioteca e escolha dos vídeos | Uma lista de seleção nativa por vídeo, com nome, duração e resolução. Envio direto, com MP4 ou MOV de até 50 MB, verificação do tipo real do arquivo e análise **antes** de enviar. Miniatura real do vídeo carregado. | `loadFromLibrary`, `uploadFor`, `sniffVideo` |
| Substituir e trocar | Substituir escolhendo outro vídeo na lista. "Trocar posição" troca vídeos, configurações e mensagens de erro juntos. | `swap()` + `swapSlots` (testado no e2e) |
| Distribuição | 50/50, 60/40, 40/60 (`SPLIT_RATIOS`), com a altura em pixels. | `layout.ts:13` |
| Enquadramento | Por vídeo: zoom de 100 a 300%, horizontal, vertical, "Centralizar". Sempre **preenche** a metade (recorte); não há modo "ajustar com faixas". | `coverCrop` |
| Tempo | Início e fim por vídeo (campos em segundos e "= posição atual"). Vídeo principal define a duração. Três modos quando o outro é mais curto: congelar, repetir, terminar no mais curto. | aba Trechos; e2e "durações diferentes" |
| Áudio | Só o superior, só o inferior, misturar (volume de 0 a 200% por vídeo) ou silenciar. Um áudio em 100% é copiado sem perda; mistura recodifica para AAC (com reserva em WASM). Aviso quando o vídeo escolhido não tem áudio. | `render.ts`, aba Áudio |
| Legendas | Ligar ou desligar, de qual vídeo vem a fala, idioma (pt, en, es). Reaproveita transcrição salva **sem gastar cota**. Transcrever mostra antes quanto da cota vai consumir. Presets de estilo, posição vertical e "Centralizar na divisa". **Não há edição do texto** das legendas. | aba Legendas; e2e "legendas automáticas" |
| Prévia | Canvas 9:16 desenhado com **as mesmas funções** do arquivo final (`splitRects`, `coverCrop`, `drawCaptions`). Única diferença intencional: a linha de divisão aparece só na prévia. | `draw()`; e2e confere posição e tempo no MP4 |
| Reprodução simultânea | O vídeo principal comanda o relógio; o outro é corrigido quando se afasta mais de 0,25 s. | `tick()` |
| Salvamento | Automático 0,7 s depois da última mudança, com estado Salvo, Salvando ou Erro no cabeçalho. | efeito de salvamento |
| Exportação | No navegador (WebCodecs): H.264 1080×1920, 30 fps. Progresso real, cancelar, aviso ao sair durante a exportação, trava entre abas do mesmo navegador, detecção de exportação interrompida. Resultado vira mídia nova na Biblioteca (`attach_split_render` exige MP4 do mesmo workspace e diferente das origens). Ações: Baixar MP4 e Abrir Biblioteca. | `generate()`, migration 25 |
| Segurança | RLS (`viewer` lê, `editor` altera). Gatilho impede origem de outro workspace e troca de workspace. RPCs conferem papel e workspace. Página filtra por `workspace_id`. | migration 25, `page.tsx` |
| Acessibilidade | Abas com setas, Home e End; rótulos e `aria-label` nos controles; `aria-live` nos estados; barra de progresso com `role=progressbar`. | `editor-tabs.tsx`, `editor.tsx` |

**Medições (app local):**
- Prévia em 1440×900: 405×720 px (23% da tela).
- Celular: o bloco "Gerar" fica em y=1.362 de 1.491 px, ou seja, rolar a página inteira para exportar.
- 0 rolagem horizontal e 0 botões cortados nos 5 tamanhos (rodada 18).

## 2. Pontos fortes
1. **A prévia mostra o mesmo que o arquivo final.** É o maior valor do editor e está coberto por e2e com MP4 real.
2. **Exportação sem custo de servidor.** Também é robusta: progresso real, cancelamento, trava e mensagens de erro claras para arquivo corrompido ou codec não suportado.
3. **Custo de IA controlado.** A transcrição salva é reaproveitada, e o consumo aparece antes de transcrever.
4. **Isolamento entre workspaces garantido no banco** (RLS, gatilhos e RPCs), não só na interface.

## 3. Problemas encontrados
Severidade: P0 = segurança, perda de dados ou falha crítica · P1 = compromete a tarefa principal · P2 = usabilidade · P3 = estética.

| # | Problema e evidência | Impacto | Causa provável | Sev. | Solução | Critério de aceitação |
|---|---|---|---|---|---|---|
| 1 | **Alteração perdida ao recarregar ou fechar a aba.** Teste local: nome alterado e página recarregada (ou aba fechada) 150 ms depois resultou em **PERDIDO** nos 2 casos. Saindo pelo botão voltar, salvou. | Perde a última alteração, de até 0,7 s, sem aviso. Baixa probabilidade, mas é perda de dados. | O salvamento espera 0,7 s e não há salvamento final nem aviso ao sair com salvamento pendente (o aviso só existe durante a exportação). | **P0** (impacto baixo) | Salvar ao esconder ou fechar a página quando houver salvamento pendente, e avisar ao sair. Só interface. | O mesmo script, recarregando e fechando a 150 ms, resulta em SALVO. |
| 2 | **Gerar de novo duplica o arquivo.** Depois de concluir, "Gerar vídeo final" continua habilitado sem nenhuma mudança. Evidência no código: a condição de desabilitar não considera `phase === "done"`. | Cada clique cria uma mídia nova igual, gastando armazenamento e cota de arquivos. | Falta o estado "nada mudou desde a última exportação". | P1 | Desabilitar até haver mudança na configuração; deixar explícito "Gerar nova versão". Só interface. | Depois de concluir, o botão fica desabilitado até alguma mudança; e2e confere 1 mídia por exportação. |
| 3 | **Duas exportações simultâneas em dispositivos diferentes.** `set_split_render_state` aceita "renderizando" sobre "renderizando"; a trava cobre só abas do mesmo navegador. | Duplicidade e "último a terminar vence" no vínculo do projeto. Raro. | Não há trava no servidor. | P2 | Recusar "renderizando" quando já há outra exportação recente, reaproveitando a regra de exportação interrompida. **Exige mudança em RPC do banco: aprovação separada.** | Segunda exportação em outro dispositivo recebe mensagem clara. |
| 4 | **Exportar exige rolar no celular.** Bloco em y=1.362 de 1.491 px. No desktop, "Exportar" no topo só rola até o bloco. | No celular, a ação principal fica escondida no fim da página. | O bloco fica no painel, que no celular desce para baixo da prévia. | P1 | Exportar no cabeçalho abre um painel de exportação (folha inferior no celular), com a confirmação de direitos e o progresso. | Exportar a partir do topo, sem rolagem, em 390×844. |
| 5 | **Escolha de vídeo por lista nativa, sem miniaturas.** Nomes cortados ("Bastidores do ensaio · 0:11 · 1080…"). | Difícil reconhecer o vídeo certo; ruim no toque. | Usa `NativeSelect`. | P2 | Lista visual da Biblioteca no painel Fontes (miniatura, nome, duração), com busca e "Usar como A/B". Os dados já vêm da página. | Escolher e substituir sem sair do editor, com miniatura e nome inteiro (dica ao passar o mouse). |
| 6 | **Linha do tempo inexistente.** Só um controle deslizante e duas barras de "trecho usado"; início e fim digitados em segundos. | Ajustar trechos é abstrato para quem não edita profissionalmente. | Não foi construída. | P2 | Linha do tempo compacta, reaproveitando os componentes do Editor de vídeo (régua, cursor, onda sonora), com 4 trilhas e alças de início e fim. Os campos em segundos continuam como alternativa precisa. | Ajustar início e fim arrastando, com o resultado igual ao digitado; navegação por teclado nas alças. |
| 7 | **Abas quebram em 2 linhas** ("Legendas" sozinha na 2ª linha) com o painel de 400 px. Efeito da correção da rodada 18, que trocou a rolagem escondida por quebra de linha. | Estética e hierarquia confusas. | 5 abas de texto numa largura curta. | P3 | Ferramentas na barra do cabeçalho, como no Editor de vídeo; o painel mostra só as propriedades. | Uma linha de ferramentas em 1366 px ou mais; barra inferior no celular. |
| 8 | **Legendas sem edição de texto.** | Erros de transcrição vão para o vídeo final sem correção. | Usa os segmentos como vieram. | P2 (nova funcionalidade) | Editar o texto de cada trecho no navegador. Os trechos já vão para `splitCaptionCues`. **Exige salvar os textos editados: definir onde (config do projeto ou transcrição), com aprovação.** | Texto editado aparece na prévia e no MP4 (e2e). |
| 9 | **Sem desfazer e refazer.** | Medo de experimentar. | Não implementado na Tela Dividida. | P2 (nova funcionalidade) | Histórico da configuração no navegador, reaproveitando o modelo do Editor de vídeo, se compatível. | Desfazer e refazer para layout, enquadramento, tempo, áudio e legendas. |
| 10 | **Correção de sincronia de até 0,25 s na prévia.** | Pequeno descompasso visível na prévia em máquinas lentas; o arquivo final é exato. | Limite de tolerância escolhido para não travar. | P3 | Medir em dispositivo fraco antes de mudar; se for preciso, reduzir a tolerância para cerca de 0,1 s com proteção contra travadas. | Descompasso medido ≤ 0,1 s em 30 s de reprodução num notebook médio. |
| 11 | **Prévia menor do que poderia no desktop largo.** 405×720 em 1440×900; espaço vazio dos dois lados. | Baixo: a prévia já domina a altura. | O limite é a altura, não a largura. | P3 | Usar a largura sobrando para o painel Fontes à esquerda (proposta). | Sem perda de tamanho da prévia sem a linha do tempo (ver trade-off na seção 5). |
| 12 | **Memória.** Carrega os dois vídeos inteiros na memória (até 50 MB cada) e mais o arquivo gerado. | Pode pesar em celular fraco. | O motor de render no navegador precisa do arquivo inteiro. | P3 | Manter (o limite de 50 MB contém o risco); só documentar o aviso para dispositivos fracos. Não reescrever o motor. | — |

**O que não encontrei:**
- nenhuma falha de segurança ou isolamento;
- nenhuma diferença entre a prévia e o arquivo final fora a linha de divisão, que é intencional.

## 4. Referências de usabilidade (princípios gerais, não verificados nas versões atuais)
| Princípio | Onde é comum | Como entra na Zellon (original) |
|---|---|---|
| Prévia como elemento dominante; ferramentas em volta | Editores móveis em geral | Canvas 9:16 no centro, painéis estreitos dos lados |
| Barra de ferramentas por intenção, com o painel mudando conforme a ferramenta | CapCut, InShot, TikTok | 5 ferramentas no cabeçalho; painel direito só com o que vale para a ferramenta ativa |
| Modelos de layout visuais (miniatura em vez de texto) | Canva | Miniaturas das proporções |
| Seleção direta na prévia (tocar no vídeo para editá-lo) | Editores de colagem | Clicar na metade A ou B seleciona o vídeo e abre o enquadramento dele |
| Linha do tempo compacta, com poucas trilhas | YouTube Create, InShot | 4 trilhas fixas (A, B, Legendas, Áudio), sem camadas livres |
| Exportação como etapa final clara, sem sair da tela | Todos | Painel de exportação a partir do cabeçalho |

**Não copiar:** a disposição exata, os ícones e os nomes proprietários desses aplicativos. A proposta usa só os componentes e tokens da Zellon.

## 5. Arquitetura proposta (protótipo: `prototipo/index.html`)
Abrir com `?tela=layout`, `?tela=legendas`, `?tela=celular` ou `?tela=estados`. **Contorno tracejado com a marca "proposto" = não existe hoje.**

- **Cabeçalho (48 px):**
  - voltar;
  - "Studio › Tela Dividida";
  - nome editável;
  - estado de salvamento real;
  - ferramentas (Vídeos · Layout · Enquadrar · Legendas · Áudio);
  - desfazer e refazer (proposto);
  - **Exportar**;
  - assistente no lugar reservado.
- **Esquerda, Fontes (272 px):**
  - cartões A e B com miniatura, nome, resolução, duração, posição, Substituir e um indicador de áudio;
  - logo abaixo, a Biblioteca com busca, miniaturas e "Usar";
  - enviar vídeo, com o limite atual.
- **Centro, prévia:**
  - canvas 9:16 com A em cima e B embaixo, rótulos A e B, legenda e seleção do vídeo ativo;
  - abaixo: play e pausa, tempo atual e total, tela cheia e zona segura (proposto).
- **Direita, propriedades (316 px):** mudam com a ferramenta.
  - **Layout:** miniaturas 50/50, 60/40 e 40/60, mais 70/30 e 30/70 (propostos); "Trocar posição" em destaque.
  - **Enquadrar:** Preencher (atual) e Ajustar (proposto); zoom, horizontal e vertical; Restaurar. O aviso "Altera o vídeo exportado. A prévia não tem zoom próprio" separa as duas coisas.
  - **Legendas:** fala de qual vídeo, idioma, estado da transcrição (sem consumo de cota), lista dos trechos (a edição de texto é proposta), estilo, posição e "Centralizar na divisa".
  - **Áudio:** principal, mistura com volume de cada vídeo e silenciar; quem fornece o áudio aparece também no cartão e na trilha.
  - **Exportação:** confirmação de direitos e "Gerar vídeo final 1080×1920", sempre no rodapé do painel.
- **Linha do tempo (≈150 px):**
  - régua, cursor com o tempo, trilhas Vídeo A e B (miniaturas propostas), Legendas (trechos) e Áudio (onda sonora);
  - resumo "trecho usado · duração final · principal";
  - zoom de tempo proposto.
- **Celular:**
  - cabeçalho com Exportar;
  - prévia de 227×404;
  - linha do tempo compacta;
  - painel contextual;
  - barra inferior com as 5 ferramentas;
  - nada depende de rolar a página até o fim para exportar.

**Trade-off medido:**

| Tela | Prévia hoje | Prévia na proposta | Diferença |
|---|---|---|---|
| 1440×900 | 405×720 | 343×609 | ≈ −15% no lado |
| 1366×768 | — | 268×477 | — |
| 1920×1080 | — | 444×789 | — |

A perda vem da linha do tempo. **Mitigação recomendada:** linha do tempo recolhível. Começa aberta em janelas com 900 px de altura ou mais e recolhida abaixo disso; recolhida, a prévia volta ao tamanho atual.

### Onde cada função atual fica (nenhuma é removida)
| Hoje | Na proposta |
|---|---|
| Aba Fontes: escolher, enviar, miniatura e dados | Painel esquerdo, Fontes e Biblioteca |
| Fontes: "Trocar posição" | Ferramenta Layout (botão em destaque), atalho em Fontes |
| Fontes: Divisão | Ferramenta Layout (miniaturas) |
| Aba Enquadramento | Ferramenta Enquadrar (por vídeo; clicar na metade da prévia seleciona) |
| Aba Trechos: início e fim em segundos, "= posição atual" | Linha do tempo (alças) e campos precisos na ferramenta Vídeos |
| Trechos: vídeo principal e modo de duração | Ferramenta Vídeos, seção Duração; o resumo aparece na barra da linha do tempo |
| Aba Áudio | Ferramenta Áudio, mais o indicador no cartão e na trilha |
| Aba Legendas | Ferramenta Legendas, mais a trilha de legendas |
| Bloco Gerar (direitos, gerar, cancelar, baixar, Biblioteca, pendências e avisos) | Rodapé do painel direito no desktop e folha de exportação no celular, com as mesmas mensagens reais |
| Nome, estado de salvamento, somente leitura | Cabeçalho (sem mudança) |

## 6. Fluxo recomendado (no mesmo ambiente, sem assistente obrigatório)
1. **Adicionar os vídeos.** O projeto vazio mostra duas áreas, "Vídeo A · em cima" e "Vídeo B · embaixo", com Escolher e Enviar.
2. **Layout e enquadramento.** Miniaturas de proporção, trocar posição e clicar no vídeo para ajustar.
3. **Áudio e legendas.** Áudio principal, transcrição salva ou transcrever (com o consumo à vista).
4. **Revisar e exportar.** Play, as pendências do validador e Exportar.

## 7. Estados
Todos estão no protótipo (`?tela=estados`):
- projeto vazio;
- só um vídeo escolhido;
- dois vídeos escolhidos;
- áudio;
- edição de legendas;
- exportação em andamento;
- exportação concluída;
- falha na exportação;
- limite de armazenamento ou do plano.

Os textos usam as mensagens reais do editor, menos o de limite de armazenamento: esse deve vir do erro real da Biblioteca. Nada de progresso inventado: só o percentual que o motor de render informa.

## 8. Plano priorizado
**Indispensável para a V1.0. Só interface, sem banco, API ou motor:**

| Item | O quê | Complexidade | Impacto | Risco |
|---|---|---|---|---|
| #1 (P0) | Salvar ao sair e avisar com salvamento pendente | Baixa (≈ ½ dia) | Elimina a perda de dados | Baixo |
| #2 (P1) | Não gerar duplicado sem mudanças | Baixa | Evita gasto de armazenamento | Baixo |
| #4 (P1) | Exportar acessível sem rolagem no celular | Média | Libera a ação principal no celular | Médio (layout móvel) |

**Pós-V1.0, ainda só interface (P2 e P3):**

| Item | O quê | Complexidade |
|---|---|---|
| #5 | Biblioteca visual | Média |
| #7 | Ferramentas no cabeçalho e painel contextual (a reorganização do protótipo) | Média |
| #6 | Linha do tempo compacta recolhível, reaproveitando o Editor de vídeo | Alta |
| #9 | Desfazer e refazer | Média |
| — | Zona segura | Baixa |
| — | Seleção direta na prévia | Baixa |
| #10 | Sincronia da prévia, depois de medir | Baixa |
| — | 70/30 e 30/70 | Baixa: mudar `SPLIT_RATIOS` e `normalizeSplit` no domínio; o render já é genérico; adicionar e2e |
| — | Modo "Ajustar" (faixas) | Média: nova função ao lado de `coverCrop` usada na prévia e no render; adicionar e2e |

70/30, 30/70 e "Ajustar" mexem no domínio e no motor de render, então precisam de aprovação.

**Exigem aprovação de banco ou API:**
- #3 (trava de exportação no servidor, RPC);
- #8 (onde salvar textos de legenda editados).

**Nenhum item tem custo de infraestrutura adicional:** tudo roda no navegador e no Supabase atual.

## 9. Critérios de aceitação gerais
- **Padrão Studio** (`docs/PADRAO_STUDIO.md`): tela cheia, tokens, `EditorHeader`, assistente no lugar reservado.
- **Responsividade:** 0 rolagem horizontal e 0 botões cortados ou escondidos em 1920, 1440, 1366, 1024×768 e 390×844; exportar sem rolar no celular.
- **Fidelidade:** a prévia continua usando as funções do render; o e2e com MP4 real continua passando (7 testes) e ganha casos para cada função nova.
- **Funções:** nenhuma das listadas na seção 5 some; os textos dos estados vêm do código real.
- **Acessibilidade:** tudo alcançável por teclado (ferramentas, alças da linha do tempo, miniaturas de layout), foco visível, alvos de toque ≥ 40 px no celular, contraste do texto secundário (#a6abc1 sobre #161927 = 7,7:1) mantido.

## 10. Plano de testes
1. **e2e de render (existente):** 7 testes de `split.spec.ts`, mais os novos (duplicidade, salvar ao sair; 70/30 e "Ajustar" se aprovados).
2. **Script de responsividade e tela cheia** (rodada 18) nos 5 tamanhos.
3. **Script de perda de dados** (seção 3, #1): recarregar e fechar a 150 ms.
4. **Teste manual autenticado na homologação, feito pelo proprietário:** escolher, enviar, trocar, enquadrar, legenda com transcrição salva, exportar e voltar.
5. **Dispositivo fraco** (celular médio): medir o descompasso da prévia e o tempo de exportação de 30 s.

## 11. Riscos
- **Técnicos.** A linha do tempo é o item de maior risco: estado de reprodução sincronizado com alças arrastáveis. Mitigação: reaproveitar os componentes do Editor de vídeo e manter os campos numéricos.
- **Comerciais.** Fazer a reformulação agora atrasa a conclusão comercial da V1.0. Recomendação: só os três itens indispensáveis entram na V1.0; o resto espera.
- **Prioridade.** As pendências comerciais (teste de pagamento, URLs de login, Resend) continuam sendo o caminho crítico.

## 12. Avaliação (critérios verificáveis, sem nota)
| Critério | Hoje | Com os indispensáveis | Com a proposta completa |
|---|---|---|---|
| Prévia igual ao arquivo final | ✅ comprovado (e2e) | ✅ | ✅, se o e2e continuar verde |
| Sem perda de dados | ❌ (teste #1) | ✅ | ✅ |
| Sem duplicidade de exportação | ❌ (código, #2) | ✅ no mesmo dispositivo | ✅ com #3 aprovado |
| Exportar sem rolar no celular | ❌ (medido) | ✅ | ✅ |
| Escolha visual de mídia | ❌ | ❌ | ✅ |
| Linha do tempo | ❌ | ❌ | ✅ |
| Desfazer e refazer | ❌ | ❌ | ✅ |
| Padrão visual Studio | ✅ (rodada 18) | ✅ | ✅ |
| Segurança e isolamento | ✅ (banco) | ✅ | ✅ |
