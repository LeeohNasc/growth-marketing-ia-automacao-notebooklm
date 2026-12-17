# CriaFlow Studio AI 3.0, Fase 1: Editor de vídeo

Data: 2026-12-04. Branch: `claude/criaflow-studio-ai`, criada a partir de `claude/criaflow-reference-ui`.

Escopo aprovado:
- layout em 4 áreas;
- linha do tempo com vários clipes (cortar, dividir, mover, duplicar, excluir, desfazer);
- áudio com música e fade;
- salvar e exportar.

Base: a auditoria em [AUDITORIA_STUDIO.md](AUDITORIA_STUDIO.md).

**Homologação:** [HOMOLOGACAO_FASE1.md](HOMOLOGACAO_FASE1.md) — funcionalidade aprovada com ressalvas; liberação em produção bloqueada até backup e migrations.

## O que foi entregue

| Recurso | Situação | Como funciona |
|---|---|---|
| Layout em 4 áreas | **Operacional** | Desktop: ferramentas, prévia 9:16, propriedades e linha do tempo com altura ajustável (arrastar ou setas ↑/↓, guardada no navegador). Celular: prévia, linha do tempo, ferramentas e propriedades, sem rolagem horizontal (390 px medido). |
| Envio e Biblioteca | **Operacional** | Reusa o envio verificado da Biblioteca (SHA-256, limites do plano, análise do worker). Os vídeos de origem nunca são alterados. |
| Prévia | **Operacional** | Canvas com reprodução, pausa e busca. Usa as mesmas funções do arquivo final (`locate`, `coverCrop`, `musicGainAt`); a prévia aplica o fade da música. |
| Linha do tempo | **Operacional** | Régua com busca por clique ou arraste; clipes proporcionais à duração; selecionar; arrastar para reordenar; alças de corte no clipe selecionado; faixa da música; cursor; zoom com "Ajustar". |
| Corte (trim) | **Operacional** | Alças na linha do tempo ou campos "Início/Fim no original" (aceitam vírgula ou ponto). Mínimo de 0,2 s por clipe. |
| Dividir | **Operacional** | Botão "Dividir" ou tecla S, no cursor. Não divide a menos de 0,2 s das bordas. |
| Mover, duplicar, excluir | **Operacional** | Arrastar ou botões ←/→; Duplicar; Excluir ou tecla Delete. |
| Desfazer e refazer | **Operacional** | Botões e atalhos Ctrl+Z, Ctrl+Shift+Z e Ctrl+Y. Até 100 etapas. Arrastar um controle conta como uma etapa só. |
| Zoom e enquadramento por clipe | **Operacional** | Zoom de 1 a 3× e posição horizontal/vertical, sem distorção (mesma regra da Tela Dividida). |
| Áudio dos clipes | **Operacional** | Volume de 0 a 200% e mudo por clipe. Na prévia o volume é limitado a 100% (limite do navegador); o arquivo final aplica o valor real. |
| Música de fundo | **Operacional, com limitação** | Áudio de um vídeo da Biblioteca. Volume, fade de entrada e de saída, posição de início e trecho. Termina com o vídeo. Com a entrega separada de áudio (migration 28, `docs/studio/AUDIO_MP3_M4A.md`), MP3 e M4A também servem como música. Não há biblioteca de músicas. |
| Salvar e autosave | **Operacional** | Salva a configuração 0,7 s depois de cada alteração. Recarregar mantém tudo (verificado no banco). |
| Exportar MP4 | **Operacional** | H.264 + AAC, 9:16, 30 fps. Resolução 1080×1920 ou 720×1280; qualidade alta ou média. Barra de progresso, cancelar e baixar o MP4. |
| Biblioteca e Composer | **Operacional** | A exportação vira uma mídia nova na Biblioteca. Depois da verificação automática, "Agendar publicação" abre Criar publicação com o vídeo já escolhido; o agendamento segue para o Calendário como qualquer publicação. |
| Projetos | **Operacional** | Criar no hub "Editor de vídeos", reabrir, duplicar e excluir (com confirmação). A exclusão mantém as origens e as exportações. |
| Isolamento | **Operacional** | RLS por workspace. O banco recusa mídia de outro workspace, mídia na lixeira, ID inválido, mais de 60 clipes e "pronto" declarado pelo cliente. |

O que **não** está nesta fase e por isso não aparece na tela: texto, legendas, filtros, layouts, templates, 16:9, rotação, velocidade e lote. Nenhum controle sem efeito foi criado.

## Arquitetura

- **`packages/domain/src/studio/timeline.ts`**: modelo puro, sem navegador.
  - Clipes, música, `locate`, `splitAt`, `trimClip`, `moveClip`, `duplicateClip`, `removeClip`, `musicGainAt`, `validateStudio`, `normalizeStudio`;
  - histórico de desfazer/refazer.
  - A prévia e o arquivo final usam as mesmas funções.
- **`supabase/migrations/20261204000027_studio_projects.sql`**: só acrescenta.
  - Tabela `studio_projects` com a configuração em JSON (até 60 KB), RLS, gatilho de integridade e RPCs de render, duplicar e excluir.
  - Coluna nova e opcional `media_assets.source_studio_id`.
  - Mesmo padrão da Tela Dividida.
- **`apps/web/lib/studio/render.ts`**: renderização no navegador (WebCodecs + mediabunny).
  - Um iterador de quadros por clipe.
  - Áudio dos clipes × volume, mais a música × volume × fade.
  - Saída AAC 48 kHz estéreo, com AAC em WASM quando o navegador não tem.
  - Reusa `PcmReader`, agora exportado por `lib/split/render.ts`; nenhuma mudança de comportamento na Tela Dividida.
- **`apps/web/app/w/[workspace]/create/studio/[id]/`**: página, editor e linha do tempo.
- **Hub** `create/page.tsx`: cartão "Editor de vídeo" e lista "Seus vídeos editados".
- **Exportação de dados (LGPD)**: `studio_projects` incluída em `EXPORT_SPEC`.

## Testes

| Suíte | Resultado |
|---|---|
| Domínio (`pnpm --filter @reelsflow/domain test`) | 142/142, dos quais 15 novos da linha do tempo |
| Conectores | 79/79 |
| Banco: RLS e integridade (`bash scripts/test-db.sh`) | 209/209, dos quais 5 novos do Studio; worker 135 + 5 ignorados (inalterado) |
| Renderização real no Chromium (`playwright.editorial.config.ts`) | 45/45 (6 novos do Studio) |
| Build de produção + e2e do app | build OK; 82 aprovados, 4 ignorados (inalterado) |
| Typecheck e lint (todo o monorepo) | sem erros |
| Contraste (`scripts/ux/contraste.mjs`) | 78/78 |

**Renderização com vídeos reais.** Os vídeos são gerados pelo ffmpeg; cada cor e tom identifica a origem. Medido com ffprobe, por pixel e pela energia de cada frequência:
- **Sequência A(1–3 s) → B(0–2 s) → A(4–5 s):**
  - duração de 5,01 s; cores na ordem certa;
  - em cada trecho, o tom do clipe certo fica cerca de 33 dB acima do outro (−24 contra −57 dB).
- **Volume e mudo:**
  - 50% de volume dá exatamente −6,0 dB;
  - o clipe mudo fica abaixo de −45 dB.
- **Música com fade de entrada de 2 s:** −40 dB no início e −21 dB depois do fade.
- **Enquadramento:** deslocar para a esquerda mostra o canto da origem que fica fora no centro.
- **720×1280, qualidade média, sem áudio:** o arquivo sai sem faixa de áudio.
- **Projeto vazio ou mídia ausente:** a exportação é bloqueada.

**Fluxo completo no app.** Supabase local, dados fictícios, Chromium, script `scripts/ux/studio-e2e.cjs`; 26 de 26 verificações OK:
- envio de 3 vídeos pelo editor;
- montagem da sequência A → B → A e cortes pelos campos;
- dividir, Ctrl+Z, Ctrl+Shift+Z e o botão Desfazer;
- mover, duplicar e excluir clipe;
- música com fade;
- recarregar a página, com a configuração conferida no banco;
- reprodução da prévia;
- exportação em 10,5 s com render e envio. O MP4 baixado foi conferido com ffprobe, pixel e áudio: mesmos resultados do teste de render;
- mídia nova ligada ao projeto;
- "Agendar publicação" abre o Composer com o vídeo;
- duplicar e excluir o projeto com confirmação;
- campo decimal "1,5";
- celular a 390 px sem rolagem horizontal;
- nenhum erro de página.

Ressalva: o worker de análise não roda no ambiente local. A passagem do vídeo exportado de "enviado" para "pronto" foi **simulada** direto no banco local, para testar o botão "Agendar". Em produção essa passagem é feita pelo worker real.

Capturas em [evidencias/](evidencias/).

## Limitações conhecidas

1. **Música só a partir de vídeo.** A Biblioteca aceita apenas MP4, MOV e WebM (restrição na tabela `media_assets` e no bucket). Aceitar MP3/M4A exige:
   - uma migration que altera uma restrição existente;
   - ajuste no worker (análise e miniatura de um arquivo sem vídeo).
   É uma mudança de backend e fica para uma decisão à parte. Preparada como entrega separada no PR #30 (migration 28), não aplicada.
2. **A aba precisa ficar aberta durante a exportação** (render no navegador, decisão já tomada). Vídeos longos em 1080p levam tempo proporcional ao computador. Se a aba fechar, o navegador avisa; depois de 1 h o projeto volta como "Exportação interrompida" e pode ser exportado de novo.
2a. **Limite de 50 MB por arquivo exportado.** O editor estima o tamanho e bloqueia antes de renderizar (ex.: 3 min em 1080p não cabem; em 720p, sim).
3. **Memória.** Todas as origens do projeto ficam carregadas no navegador. O limite atual é 50 MB por arquivo e 60 clipes; não foi medido com dezenas de origens grandes.
4. **Prévia × arquivo.** A prévia usa os elementos `<video>` do navegador, sincronizados a cada quadro (tolerância de 0,3 s). Pode haver pequenos atrasos na troca de clipe. O arquivo final é exato por quadro.
5. **Desfazer/refazer** vale só durante a sessão. Ao reabrir o projeto, o histórico começa vazio (a edição em si fica salva).
6. **Aviso de hidratação pré-existente** no hub de editores, em modo de desenvolvimento: `caret-color` nos campos ocultos dos formulários. Aparece também nos cartões que já existiam e não foi introduzido aqui.
7. **Lacuna pré-existente**: a Tela Dividida não tem botões de duplicar e excluir (ver a auditoria). Não foi alterada.

## Produção: nada aplicado

- A migration 27 foi aplicada **só** no banco efêmero de testes e no Supabase local.
- Aplicar em produção exige autorização explícita. Antes disso, a rota do editor responde com erro, porque a tabela não existe.
- Nenhum segredo foi alterado; nenhum deploy, merge, publicação real ou cobrança.

## Próximas fases (não iniciadas)

- **Fase 2:** Card Editorial no Studio, texto, marca-d'água por workspace, filtros com predefinições, formatos 4:5, 1:1 e 16:9, templates.
- **Fase 3:** legendas com a API Whisper da OpenAI. Exige:
  - chave cadastrada pelo formulário seguro do ambiente, nunca no chat;
  - aviso de privacidade (envio de áudio a terceiro);
  - uma estimativa de custo por minuto confirmada na página oficial de preços antes de habilitar.
- **Fase 4:** lote em fila no navegador, predefinições, integração ampliada com Composer e Calendário.
