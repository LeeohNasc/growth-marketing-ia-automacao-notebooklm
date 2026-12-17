# Zellon AI 5.3 RC1 — Product Refinement (homologação)

- **Branch:** `claude/zellon-redesign`. O PR #35 continua em rascunho, sem merge.
- **Ponto de partida:** `857e3e1` (5.2 RC2). Repositório local igual ao remoto, 45 migrations na homologação e deploy `dpl_2vYRUNhm3r5J8sAqisEpjPjnVc8g` READY, tudo conferido antes da primeira alteração.
- **Homologação:** `criaflow-demo.vercel.app`, deploy **`dpl_6UbsrppjJp62J3izSg3F2y8d7VkL`** (READY, promovido, `/login` 200). Supabase `oejdfucnvrsusdbjkfmm` com **46 migrations** (51 aplicada).
- **Não foram alterados:** produção, Stripe (continua sem Live), preços, planos comerciais, orçamento de IA, Apify (segue descontinuada), download do YouTube (continua desligado) e o limite de 50 MB por arquivo. Nada foi publicado em redes sociais e nenhum serviço foi contratado.

**Classificação: aprovada com ressalvas, apenas para homologação e beta sem cobrança.** O lançamento comercial continua adiado. Os motivos estão nas seções 5 e 8.

## 1. Painel por área

Legenda de status:
- **OK**: implementado e com evidência medida.
- **Implementado / sem teste de interação**: o código compila, passa em lint, build e regressão, mas nenhum teste executa a ação nova.
- **Sem mudança**: área auditada ou revalidada, sem alteração de código.

| ÁREA | STATUS | TESTES | PENDÊNCIAS | PRÓXIMA AÇÃO |
|---|---|---|---|---|
| Infraestrutura gratuita: tetos de armazenamento | **OK** | DB 5/5 novos (`infra-storage.test.ts`); homologação: bloqueio real `plan limit: infra_storage_workspace` na beta1; telas 11/11 | Tetos definidos por estimativa (200 MB/workspace, 900 MB no total), sem dado de uso real de clientes | Revisar os tetos após 2 semanas de beta (`update app.infra_settings`), sem nova migration |
| Infra: limites reais na interface | **OK** | Homologação: Biblioteca beta1 "286 MB de 200 MB · limite atingido" com `role=alert`; beta4 mobile "80 MB de 200 MB"; Início mostra o mesmo limite | Tela Plano e faturamento ainda mostra o limite comercial do plano (10 GB) | Mostrar ali também o limite da fase beta |
| Infra: estimativa de exportação e sugestão de resolução | **OK** (Studio) / **Implementado / sem teste de interação** (Auto Clips) | Render longo 6/6: 3 min 1080p alta = 86,1 MB e média = 55 MB (bloqueados antes do render); 720p média = 27,2 MB (cabe) | O botão "Usar … (cabe em 50 MB)" não tem teste E2E; a qualidade média automática do Auto Clips também não | E2E do botão no editor |
| Infra: órfãos e duplicados | **Auditado** | Bucket: 93 mídias (484,6 MB), 56 miniaturas (2,74 MB), **41 órfãos (1,15 MB)**; 6 grupos de sha256 duplicado no mesmo workspace | Órfãos sem limpeza automática (impacto 0,2%); 1 mídia em `uploading` | Rotina de limpeza de órfãos com mais de 24 h (sem exclusão manual nesta RC) |
| Auto Clips Pro | **OK** (fluxo existente) + **Implementado / sem teste de interação** (novidades) | Regressão homologação 31/31; render real (inclui `autoclips.spec`, MP4 h264 1080×1920 + AAC, cortes e legenda queimada) 72/72; aceita SRT/VTT (homologação) | Título editável, cancelar transcrição, reuso do áudio extraído e prévia que baixa o vídeo **sem teste automatizado**; descrição/hashtags por corte **não implementadas** | E2E da UI do Auto Clips com transcrição simulada |
| Studio Pro | **OK** | Render real 72/72 + longo 6/6 (sincronia ≤ 16 ms, SSIM ≥ 0,9895); zonas seguras na homologação 3/3 | Vazamentos corrigidos sem medição de memória antes/depois; preview sem limitador (só a exportação limita); não há recorte livre | Medir heap com 10 exportações seguidas |
| Smart Import | **OK** (sem regressão) | Regressão homologação 31/31; rotas 43/43; erro novo `storage_full` coberto pela lógica de mapeamento | Itens de progresso, retomada e cancelamento já existiam desde o 5.1/RC4; nada novo além da mensagem de falta de espaço | — |
| IA (assistente, conteúdo, cortes, transcrição) | **Sem mudança** (auditoria de consumo) | DB 342/342 (inclui `ai*.test.ts`, `transcribe.test.ts`); consumo medido (seção 6) | Descrição social por corte não gerada pela IA | Avaliar no 5.4 dentro do orçamento atual |
| Automação de redes (Zernio, calendário, fila, campanhas) | **Sem mudança** (revalidada sem publicar) | DB `zernio`/`scheduling`/`instagram`/`meta` (dentro de 342/342); worker 163/163; varredura de telas 45/45 (calendário, fila, campanhas, contas, histórico) | Nenhum teste contra redes reais (proibido nesta fase) | — |
| UX/UI | **OK** (sem regressão) | Varredura 22 rotas × desktop/mobile + anônimo = 45/45; E2E 96/96 | Nenhum redesenho; mudanças pontuais (capacidade, zonas seguras, título do corte) | — |
| Segurança e isolamento | **OK** | Isolamento beta4→beta1 11/11 + capacidade da beta1 invisível para a beta4 (404); `storage_capacity` nega não membro e anônimo (DB); advisors: 0 ERROR | Alertas WARN conhecidos (funções SECURITY DEFINER com checagem interna; proteção de senha vazada desligada) | Proteção de senha vazada: decisão de plano do Supabase |

## 2. Funcionalidades entregues nesta RC

1. **Migration 51 — tetos de armazenamento da infraestrutura** (`20261228000051_infra_storage_caps.sql`, rollback em `docs/rollback/20261228000051_down.sql`):
   - `app.infra_settings` define 200 MB por workspace e 900 MB no total, medidos no bucket `media`. É ajustável sem migration.
   - Um gatilho próprio roda depois do limite do plano, que continua sendo o erro mostrado quando também estoura. Os planos e `app.workspace_limits` **não mudaram**.
   - `public.storage_capacity` devolve uso, limite efetivo, limite do plano, máximo por arquivo e "serviço cheio", sem expor o uso de outros clientes.
   - Nada é apagado: um workspace acima do teto mantém os arquivos e só deixa de receber novos.
   - Validação local: aplicar → reverter → reaplicar.
2. **Limites reais na interface:** a Biblioteca, na área de envio, mostra uso, limite, máximo por arquivo e alertas. O Início usa o limite efetivo. A importação por link, o Card Editorial e a Biblioteca do Split/Studio passam a mostrar mensagens específicas de falta de espaço, em vez de "não foi possível salvar".
3. **Auto Clips:**
   - Reaproveita o áudio extraído de MOV ou de vídeos com mais de 24 MB, sem nova extração, novo envio ou nova transcrição paga. "Usar salva" também encontra a transcrição desse áudio.
   - A transcrição pode ser cancelada.
   - O título de cada corte é editável.
   - Cada corte mostra um rótulo editorial ("destaque forte / bom trecho / trecho regular") junto da nota, mantendo o aviso de que não é previsão de alcance.
   - A prévia baixa o vídeo quando necessário; antes, o botão não fazia nada.
   - Aceita legendas SRT e VTT.
   - Usa qualidade média automaticamente quando o corte passaria de 50 MB.
4. **Studio:**
   - Botão de um clique para a primeira configuração que cabe em 50 MB.
   - Zonas seguras 9:16 (Reels, Shorts e TikTok) na prévia; não saem no arquivo.
   - Mensagem de importação cita SRT/VTT.

## 3. Bugs corrigidos

| Bug | Causa | Correção |
|---|---|---|
| Vazamento de memória: endereços locais de vídeos adicionados depois da abertura nunca eram liberados | A limpeza ao sair do editor capturava as fontes da primeira renderização | A lista de fontes fica numa `ref` e tudo é liberado ao sair |
| Cada exportação no Studio mantinha o MP4 inteiro na memória | `createObjectURL` sem `revokeObjectURL` | A exportação anterior é liberada na nova exportação e ao sair |
| Em erro ou cancelamento da exportação, decodificadores e quadros ficavam abertos | `finally` sem encerrar os iteradores | Os iteradores são encerrados no `finally` (render 78/78 depois da mudança) |
| Repetir "Transcrever" num MOV ou num vídeo com mais de 24 MB extraía e enviava o áudio de novo (gastava armazenamento) | A transcrição ficava associada ao áudio, não ao vídeo | Associação vídeo → áudio no navegador e reuso |
| A prévia do corte não fazia nada quando os cortes vinham de uma transcrição salva | O vídeo não estava baixado | A prévia baixa o vídeo e avisa em caso de falha |
| Falta de espaço aparecia como "o arquivo foi baixado, mas não foi possível salvar" | Erro de limite tratado como falha genérica | Código `storage_full`, sem novas tentativas inúteis |

## 4. Testes executados (medidos nesta RC)

| Suíte | Resultado |
|---|---|
| Typecheck (`web`, `worker`, `domain`, `connectors`, testes de banco) | 5/5 sem erros |
| Lint (`apps/web`) | sem erros |
| Build de produção (`next build`) | OK |
| Domínio | 388/388 |
| Banco (RLS, RPCs, cotas) | **342/342** (+5 novos) |
| API (rotas) | 43/43 |
| Worker | 163 aprovados, 5 pulados (exigem credenciais reais) |
| E2E desktop + mobile | 96 aprovados, 4 pulados |
| Renderização real de vídeo | 72/72 + longos 6/6 = **78/78** |
| Homologação: telas 5.3 (capacidade, zonas seguras, SRT/VTT, isolamento) | 11/11 |
| Homologação: varredura de 22 áreas × desktop/mobile + anônimo | 45/45 |
| Homologação: isolamento entre clientes | 11/11 |
| Homologação: regressão do Auto Clips/Smart Import | 31/31 |
| Homologação: bloqueio real do teto de armazenamento (transação revertida) | OK (`plan limit: infra_storage_workspace`) |

**Testes reprovados:** nenhum na versão final. Durante o desenvolvimento houve duas falhas, ambas corrigidas:
- Um teste de banco novo continuava a transação depois do erro esperado. Corrigido com `savepoint`.
- O script de homologação chamava uma rota que não existe (`/api/health`, 404). A falha era do script, não do app; a chamada foi removida.

Evidências: `docs/evidencias/zellon-5-3/` (JSON das execuções na homologação, `render-longo.jsonl` e 3 capturas).

## 5. Limitações atuais (sem maquiagem)

1. **Capacidade real:** 200 MB por workspace e 900 MB no total, contra 10 GB a 1 TB nos planos comerciais. O catálogo comercial **não pode** ser vendido nesta infraestrutura. Na homologação o bucket já usa 488,5 MB (~54% do teto global), e a beta1 (286 MB) está acima do teto: não envia mais nada até liberar espaço.
2. **Novidades do Auto Clips sem teste de interação:** título editável, cancelar transcrição, reuso do áudio e prévia sob demanda. Passaram typecheck, lint, build e a regressão de 31 casos, mas nenhum teste executa essas ações.
3. **Não implementado no Auto Clips:** descrição social e hashtags por corte; rastreamento de rosto (o enquadramento é manual); prévia com recorte 9:16 e legenda (a prévia mostra o vídeo original).
4. **Studio:** a prévia não tem limitador (o pico da exportação é limitado a −1 dBFS, a prévia não). Não há recorte livre nem modo letterbox. Os testes de render cobrem só 2 dos 5 estilos de legenda.
5. **Órfãos:** 41 objetos (1,15 MB) sem limpeza automática.
6. **A exportação de 3 min em 1080p não cabe em 50 MB** em nenhuma qualidade (86,1 e 55 MB). Em 720p média cabe (27,2 MB). O editor bloqueia antes do render e agora oferece a troca com um clique.
7. Pico de memória do Chromium na exportação 1080p: 2,2 a 2,6 GB. Pode falhar em celulares e computadores com pouca RAM.

## 6. Consumo de infraestrutura e IA (homologação, medido)

| Recurso | Uso | Limite |
|---|---|---|
| Storage (bucket `media`) | 488,5 MB (190 objetos) | Supabase Free ~1 GB (confirmar no painel); teto do app 900 MB |
| Banco | ~23 MB | Free 500 MB |
| IA (texto, Groq) | 75 requisições, **US$ 0,053** no total (14 a 16/12) | orçamento global inalterado: US$ 0,50/dia; 800 requisições/mês por workspace |
| Transcrição (Groq Whisper) | 4 transcrições, **100 s** de áudio | teto total de 600 s, 300 s por pedido (inalterados) |

Nenhum orçamento foi alterado. A reutilização do áudio extraído reduz custo e armazenamento em novas tentativas, mas a economia ainda não foi medida.

## 7. Commits

- `b2e025a` — tetos de armazenamento da infraestrutura (migration 51) e limites reais na interface
- `2a0c107` — Auto Clips e Studio: reuso de transcrição, cancelamento, título editável, zonas seguras, memória
- commit deste relatório e das evidências

## 8. Recomendações para a 5.4

1. **E2E da interface do Auto Clips** com transcrição simulada, cobrindo título, cancelar, reuso e prévia. É a principal lacuna de evidência desta RC.
2. Rotina de limpeza de órfãos e de uploads parados em `uploading`.
3. Medir memória do Studio em exportações seguidas para confirmar o efeito das correções.
4. Mostrar o limite da fase beta também em Plano e faturamento.
5. Antes de qualquer lançamento pago, decidir sobre a infraestrutura (Supabase Pro ou storage externo). Sem isso, o catálogo de 10 GB a 1 TB por workspace é incompatível.
6. Descrição e hashtags por corte, dentro do orçamento atual de IA (custo medido: ~US$ 0,0008 por requisição de agente).
