# Zellon AI — Studio Advanced RC1

## Escopo
Evolução do editor de vídeo, baseada no commit `eec7c1ae2e403f76f3114391fe0fc0853356d415` de `claude/zellon-redesign`. Sem mudança no motor de renderização, contratos de persistência, RLS, worker, migrations, limites, planos, APIs ou infraestrutura. Nenhuma mídia de cliente utilizada. O nome RC1 é uma identificação desta entrega de código, não uma versão promovida.

## Entrega
- Timeline com trilhas identificadas e rótulos fixos ao rolar, eixo de tempo único, escala real dos clipes, rolagem vertical/horizontal interna e zoom que ajusta também vídeos longos.
- Miniaturas reais da primeira imagem decodificada da mídia já carregada, cache local e decodificação sequencial, interrompida durante reprodução/exportação. Não é uma filmstrip temporal; arquivos ainda não carregados mostram o ícone de vídeo. Nenhuma chamada remota adicional.
- Legendas na timeline, com clique para buscar no tempo e abrir o painel correspondente.
- Encaixe magnético (desligável): régua nos cortes e marcadores, fim do trim no cursor/marcadores e extremidades de textos/sobreposições nos cortes/cursor/marcadores. O trim inicial continua ripple; não muda a posição inicial da sequência. A escala fica estável durante o corte por alça; “Ajustar” retorna ao zoom automático.
- Marcadores locais por workspace/projeto (até 100, persistidos no navegador), navegação entre cortes e marcadores e busca por teclado (setas: 1 quadro; Shift+setas: 1 s; Home/End).
- Biblioteca com busca insensível a acentos, nomes em duas linhas e ações Adicionar/Sobrepor explícitas. Estado vazio com CTA funcional.
- Atalhos fixos de propriedades Vídeo/Áudio/Cor/Saída; separação dos controles de áudio; seleção exclusiva de clipe/texto/sobreposição ao usar a timeline. Controles existentes continuam acessíveis.
- Mesma lógica de edição, histórico e exportação do domínio. A movimentação da sobreposição é limitada ao espaço livre para não encurtar acidentalmente o clipe durante o arraste.

## Evidências
- `pnpm typecheck`, `pnpm lint` (5 pacotes) e `pnpm build`: aprovados localmente, com Supabase apontando para endereço inoperante e chave fictícia.
- Domínio: 394 de 394 testes, incluindo 5 testes novos para encaixe, marcadores e navegação.
- Harness do editor real (React/Next UI e domínio reais; servidor Supabase e ações simulados): 6 cenários aprovados, incluindo miniaturas de MP4 reais, busca, faixa de legendas, seleção, navegação, persistência local, corte magnético e undo, modo leitor, CTA e larguras 320/390/768 px.
- Render existente: teste da sequência A → B → A aprovado (MP4 H.264 1080×1920, AAC, duração, pixels e bandas de áudio conferidos por ffprobe/ffmpeg).
- Capturas com vídeos sintéticos: [desktop 1440×900](evidencias/studio-advanced-rc1/desktop.png) e [celular 390×844](evidencias/studio-advanced-rc1/mobile.png). Sem erros JS na captura final, sem estouro horizontal medido.
- O download oficial do Chromium pelo Playwright foi bloqueado pelo ambiente (403); os testes foram executados com Chromium headless alternativo instalado temporariamente fora do repositório. Nenhuma dependência foi adicionada ao produto.

## Limites e próximos passos
- Não validado em uma conta autenticada na homologação, nem em aparelho de toque físico. O harness usa dados sintéticos e serviços simulados, não substitui E2E remoto.
- Waveform real, animações, velocidade e transições de vídeo, rotação/opacidade e keyframes ficam para etapas posteriores; exigem validação de tempo/áudio e/ou equivalência entre prévia e render.
- Marcadores são referências de edição locais, não são sincronizados entre aparelhos, não entram no histórico do projeto e não saem no MP4.
- Não foi medida a memória em vídeos longos nem executada toda a regressão de render. As miniaturas pequenas não realizam downloads novos, mas decodificam imagens em segundo plano.
- Classificação: **APROVADA COM RESSALVAS** para revisão do PR e testes de homologação, não para produção. Nenhum merge/deploy manual autorizado nesta entrega.
