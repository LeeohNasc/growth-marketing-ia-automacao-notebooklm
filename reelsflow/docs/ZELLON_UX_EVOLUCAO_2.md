# Zellon AI — Evolução de UX, entrega 2

Ambiente: **homologação** (`criaflow-demo.vercel.app`, Supabase `oejdfucnvrsusdbjkfmm`, plano Free). Produção, pagamentos, orçamento e PR #35 não foram tocados. Nenhuma publicação em rede social, nenhum agendamento e nenhuma gravação de dados durante os testes.

Implantação validada: `dpl_Dc6FHHuH83nLaYYBrHum4AWzjoz2` (promovida na homologação).

Escopo das alterações: **somente interface web** (11 arquivos + 1 componente novo). Nenhuma mudança em banco, migrations, worker, domínio, ações de servidor ou regras de autorização.

## O que mudou

| Prioridade | Mudança | Dados |
|---|---|---|
| P1 Início | PR #37 incorporado (fast-forward, `c8768bb`): "Precisa da sua ação" virou lista compacta com divisores. Título, contador, ícones de tom, textos e CTAs preservados. | Reais |
| P2 Composer | Fluxo em 4 etapas (Conteúdo · Destinos · Legenda · Horário e revisão), indicador de etapas clicável, "Voltar/Continuar/Revisar agendamento". Destinos em lista: perfis pausados ou sem autorização ficam **desabilitados** com "Pausada · não elegível" / "Reconectar · não elegível" (se já vierem marcados numa edição, podem ser desmarcados e a confirmação existente continua valendo). Revisão final com "Alterar" por linha e lista do que falta; horário a menos de 10 min avisa e bloqueia "Agendar" no navegador. Erro do servidor leva à etapa do campo. Prévia some no celular nas etapas 1–2 (não ocupa a tela). | Reais; servidor revalida tudo como antes |
| P3 Resultados | Abas Audiência / Operação / Ranking / Análise individual / Insights. Legenda "0 · Indisponível · Acumulado · No período · Simulado". Etiquetas "No período"/"Acumulado" nos cartões. Aviso "Dados desatualizados" calculado da última sincronização **real** (> 6 h). Filtro por rede (só aparece com 2+ redes). Texto de método movido para "Cobertura e metodologia". | Reais; nada estimado |
| P4 Studio | Hub com 4 ferramentas compactas (Editor, Auto Clips, Card, Tela dividida) e tabela "Meus projetos" com busca, tipo, situação, ordenação e paginação (20/página). Tela dividida em abas Fontes/Enquadramento/Trechos/Áudio (aviso de áudio silenciado na aba e no rótulo). Card Editorial em abas Conteúdo/Estilo/Exportação. Auto Clips com indicador de 4 etapas ligado ao progresso real. Painéis usam `hidden`: nenhum controle perde estado ao trocar de aba. | Reais |
| P5 Refinamento | Notificações com filtros Todas/Não lidas/Problemas/Sistema e botão de ação por tipo (só navegação). Título do Assistente alinhado ao menu ("Assistente IA"). Componentes reutilizáveis: `Stepper`, `EditorTabs`. | Reais |

### Auditados sem mudança (já atendiam à referência)
Biblioteca (grade/lista, filtros), Calendário (painel do dia, confirmação de lote da entrega 1), Planejar em lote (3 etapas numeradas), Publicações (grupos com contagem), Configurações (3 cartões depois da separação de Equipe e Plano). Editor de vídeo: já tem modo foco, abas e timeline; não foi alterado nesta entrega (2.235 linhas, risco alto × ganho baixo).

## Testes (medidos)

| Verificação | Resultado |
|---|---|
| tsc / eslint / next build | OK / OK / OK |
| E2E (Playwright local) | 98 aprovados, 4 ignorados |
| Domínio (vitest) | 388/388 |
| Contraste | todos os pares aprovados |
| Homologação — entrega 2 (`homolog-ux3.json`) | **48/48** |
| Regressão homologação ux1 / ux2 | 30/30 · 22/22 |
| Regressão survey / tenant / rc2 / z53 | 45/45 · 11/11 · 31/31 · 11/11 |
| Banco / worker | não reexecutados: nenhuma alteração nessas camadas (`git diff` restrito a `apps/web`) |

Responsivo: sem rolagem horizontal em 7 telas (Início, Composer, Studio, Resultados ×2, Notificações, Auto Clips) a 320/375/768/1024/1366/1920 px — após corrigir 3 estouros encontrados no 1º teste (filtro de redes, etiqueta do cartão a 1024 px, largura mínima da tabela).

Falhas encontradas e corrigidas durante a validação: barra de abas esmagada no editor (altura mínima), etapas futuras marcadas como concluídas, coluna Nome estreita na tabela, prévia ocupando a tela no celular, aviso duplicado, erro de tipo que quebrou um build.

## Pendências e ressalvas

- **INP/LCP desta entrega não remedidos** (a entrega 1 mediu LCP ≤ 1,5 s nas telas principais). Não declaro desempenho sem medição.
- Leitor de tela real (NVDA/VoiceOver) não testado; a estrutura segue padrões ARIA (abas com setas/Home/End, `aria-current="step"`).
- Tabela "Meus projetos" filtra em memória até 200 projetos por tipo (limite que já existia); acima disso precisa de paginação no banco.
- Contas beta (beta1) não têm contas conectadas: o Composer foi validado no workspace demo `estudio-aurora` (contas simuladas + 3 pausadas).
- Publicações: KPI cards da referência não adicionados — as contagens já aparecem nas abas; duplicar seria ruído.

## Classificação por módulo

| Módulo | Classificação |
|---|---|
| Início (PR #37) | Aprovado |
| Composer em etapas | Aprovado com ressalvas (sem medição de INP) |
| Resultados | Aprovado |
| Studio hub | Aprovado com ressalvas (filtro em memória até 200/tipo) |
| Tela dividida / Card Editorial (abas) | Aprovado |
| Auto Clips (indicador) | Aprovado |
| Notificações | Aprovado |
| Editor de vídeo | Pendente de validação (sem mudança nesta entrega) |
