# Zellon AI — Evolução de UX, entrega 1 (Fases 1–3 parciais)

Branch `claude/zellon-redesign` · base `5c7492d` · commits `9d8e144`, `7fb1805` `b8ca82f`.
Ambiente validado: **homologação** (`oejdfucnvrsusdbjkfmm`, Vercel de homologação). Produção não foi tocada; nenhuma migration nova.

## 1. Auditoria inicial — problemas das referências × código real

| Problema apontado | Situação encontrada | Ação |
|---|---|---|
| Armazenamento divergente entre Início e Plano | **Confirmado**: Plano media o uso contra o limite do plano (10–100 GB); Biblioteca/Início já usavam o teto operacional de 200 MB | Corrigido |
| Menu sem grupos Operação/Criação/Inteligência/Workspace | **Confirmado**: 2 grupos; Campanhas, Automações e Plano escondidos em abas | Corrigido |
| Composer pré-seleciona conta pausada/expirada | **Confirmado**: a pré-seleção só olhava `status=active` (conta pausada passava); servidor só recusava desconectadas | Corrigido (cliente + servidor) |
| Assistente flutuante cobrindo botões de agendar | **Não reproduzido**: já existe desvio automático; medido em 7 larguras, 0 sobreposições | Sem mudança |
| Métricas sem sincronização exibidas como zero | **Não reproduzido**: o Início mostra "—" e "sem métricas no período" | Sem mudança |
| Campanhas com ID técnico como nome | **Não reproduzido**: nomes gerados são legíveis ("Publicação rápida · vídeo · data", "Lote · N conteúdos · data"); "Lote f8d" em homologação foi digitado em teste | Sem mudança |
| Campanhas sem busca, filtros, paginação e arquivadas | **Confirmado** (e a página carregava todas as publicações do workspace) | Corrigido |
| 75 avisos repetidos | **Confirmado**: lista plana, um por linha | Corrigido (agrupamento) |
| Aprovação de lote sem escopo explícito | **Parcial**: botão dizia "Aprovar lote (N)", sem confirmação quando o dia mostra só parte | Corrigido |
| Tela dividida exportando sem áudio sem aviso | **Confirmado** para "Silenciar ambos", mistura sem áudio e volume 0 | Corrigido |
| Fila sem motivo/tentativas/conta simulada | **Não reproduzido**: já mostra motivo (ou "Sem motivo registrado"), tentativas e selo de teste | Sem mudança |
| Calendário sem visões/filtros | **Não reproduzido**: mês/semana/dia/lista; filtros por rede, formato, conta, campanha e status | Sem mudança |
| Aviso "fila pausada" no Início | **Bug achado na auditoria**: levava a Configurações; o controle fica em Publicações | Corrigido |

## 2. O que mudou

- **Navegação**: 4 grupos com título; 15 itens; endereços antigos preservados. Equipe ganhou `/team` (a seção foi movida de Configurações, não duplicada; mesmas ações e permissões). Rótulos em PT/EN/ES.
- **Plano e faturamento**: armazenamento lido de `storage_capacity` (mesma fonte da Biblioteca e do Início). Mostra limite operacional (200 MB, fase beta) e o contratado no plano; sem leitura → "Em verificação", sem porcentagem.
- **Composer**: conta pausada/sem autorização nunca é pré-selecionada. Agendar nelas exige marcar "Agendar mesmo assim"; o servidor recusa sem essa confirmação. "Salvar como planejado" continua livre (não entra na fila).
- **Avisos**: mesmo tipo no mesmo dia (fuso do workspace) vira uma linha com contador e horários expansíveis. Nada apagado.
- **Calendário**: aprovar/agendar lote abre confirmação com o total do lote e quantos itens o dia mostra.
- **Tela dividida**: aviso não bloqueante "Áudio silenciado: o vídeo final será exportado sem som."
- **Campanhas**: busca literal, situação (padrão: em andamento), tipo, 25 por página, filtros no banco.
- **Design system**: paleta oficial nos tokens do tema claro (#5A2CE3, #15192D, #F5F6F9, #172033, #526075, #DCE1E9, #20734B, #8C4B11, #AD3343). Tema escuro inalterado. Logo preservado.

## 3. Testes (resultados reais)

| Verificação | Resultado |
|---|---|
| tsc (web) / eslint / build | OK / OK / OK |
| Domínio | 388/388 (inclui 5 novas asserções de áudio silenciado) |
| Banco / rotas / worker | 342/342 · 43/43 · 163 (+5 ignorados) |
| E2E web | 98 aprovados, 4 ignorados (antes 96; +2 do endereço `/team`) |
| Contraste WCAG 2.2 AA (`scripts/ux/contraste.mjs`) | 78/78 pares |
| Homologação — nova validação `ux1` | 30/30 (menu, Plano, Equipe, avisos, Composer, 375 px, console sem erros) |
| Homologação — `ux2` | 22/22 (Campanhas, 7 larguras × 8 telas sem rolagem horizontal, assistente × botões em 7 larguras, LCP/CLS) |
| Regressão de homologação existente | survey 45/45 · tenant 11/11 · rc2 31/31 · z53 11/11 |

Uma falha intermediária do `ux1` (Biblioteca × Plano) era do script (a linha de capacidade fica em `?enviar=1`); corrigido no script, resultado final 285 MB × 285 MB.

## 4. Performance (homologação, 1440 px, sessão autenticada, laboratório)

| Tela | LCP | CLS |
|---|---|---|
| Início | 1128 ms | 0 |
| Biblioteca | 1432 ms | 0 |
| Calendário | 524 ms | 0 |
| Campanhas | 628 ms | 0 |

Limitações: medição única, sem "antes" comparável desta missão; **INP não foi medido de forma confiável** (o clique sintético não gerou evento ≥16 ms). Não declaro meta de INP atingida.

## 5. Classificação por módulo

| Módulo | Status |
|---|---|
| Navegação | Aprovado com ressalvas (menu longo; recolhível e rolável, sem teste com usuário) |
| Plano e faturamento | Aprovado |
| Início | Aprovado com ressalvas (sem mudança estrutural; layout das referências não aplicado) |
| Composer | Aprovado com ressalvas (fluxo de 6 etapas não implementado) |
| Avisos | Aprovado |
| Calendário | Aprovado com ressalvas (conflitos/fuso não reauditados nesta entrega) |
| Campanhas | Aprovado |
| Fila / Publicações | Aprovado (já atendia) |
| Tela dividida | Aprovado com ressalvas (só o aviso de áudio) |
| Design system (cores) | Aprovado com ressalvas (componentes não revisados um a um) |
| Biblioteca, Studio hub, Editor, Card Editorial, Auto Clips, Resultados, Assistente, Planejar em lote | Pendente de validação (não alterados nesta entrega) |

## 6. Pendências e riscos

- Não feitos: Composer em 6 etapas; Studio hub com tabela "Meus projetos"; seletor de mídia compacto reutilizável; Resultados com distinção zero/indisponível/simulado/acumulado; modo foco; WCAG completo (só contraste e rolagem horizontal foram medidos).
- Risco: quem usava a seção Equipe dentro de Configurações agora encontra um link; a página nova está no menu.
- Risco: a mudança de cor muda capturas visuais antigas (comparações de pixel anteriores deixam de valer).
- Produção: **não implantado**. Requer sua autorização.
