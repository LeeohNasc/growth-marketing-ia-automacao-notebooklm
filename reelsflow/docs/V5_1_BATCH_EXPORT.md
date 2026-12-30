# Batch Export Engine V5.1 — escopo, resultado e limites

Branch `claude/zellon-estabilizacao`, 30/12/2026. Ambiente: homologação (`criaflow-demo`, Supabase `oejdfucnvrsusdbjkfmm`).
Nada foi publicado, cobrado ou alterado em produção. Sem migration nova.

## O que foi entregue
- **Fila de exportação em lote** (`/w/[ws]/create/export`, menu Studio → "Exportação em lote"): o cliente escolhe até 10 projetos do Studio (o mesmo `BULK_MAX` da edição em massa; nenhuma cota foi ampliada). Os projetos podem ser rascunhos da edição em massa, cortes do Auto Clips ou projetos manuais.
- **Opções da fila:** kit da marca (legenda e logotipo como marca-d'água), formato (9:16, 1:1, 4:5 ou 16:9; padrão: o de cada projeto) e resolução (1080p ou 720p).
- **Durante a fila:** progresso por item e total, parar (cancela o item atual e os pendentes), tirar da fila, repetir só as falhas (os concluídos nunca são refeitos).
- **Resultados:** baixar (URL assinada), "Ver na Biblioteca" e "Agendar". Agendar abre `create/quick?media=` e não publica nada sozinho.
- **Integração com a Biblioteca:** o resultado da edição em massa ganhou o botão "Exportar estes rascunhos em lote", que abre a fila com os rascunhos marcados.
- **Tags** (pendência da V5.0): aparecem no modo lista (até 3 + "+N") e nos detalhes da mídia, onde também é possível adicionar ou remover.
- **Reaproveitamento:** a fila usa o MESMO renderizador do Studio (`renderStudioVideo`), o mesmo envio verificado (`uploadToLibrary` → `begin_media_upload`, com limites do plano e 50 MB por arquivo) e os mesmos RPCs (`attach_studio_render`, `set_studio_render_state`). Não há caminho de servidor novo.

## Regras de segurança e de recursos
- **Sequencial:** a máquina de estados pura (`packages/domain/src/studio/export-queue.ts`) nunca entrega um segundo item enquanto houver um em andamento.
- **Leitura do projeto:** cada item relê o projeto com RLS e filtro `workspace_id`. Os RPCs conferem papel de editor e workspace no banco; o front não é a única barreira.
- **Kit e formato são aplicados numa CÓPIA em memória.** O projeto salvo não muda. Quando há kit ou outro formato, o arquivo é uma **variante**: vai só para a Biblioteca e NÃO substitui o vídeo ligado ao projeto nem o seu estado (correção feita durante a homologação, ver abaixo).
- **Memória:** o cache de origens guarda só o que o próximo item usa. Os bitmaps do logotipo são fechados (`close()`). O MP4 pronto é enviado e descartado. O progresso atualiza a tela no máximo ~6×/s e não grava no armazenamento local a cada quadro.
- **Estado da fila** em `localStorage` (`zellon:export-queue:<workspace>`), validado ao ler (UUID, estados, tamanho ≤ 200 KB). O item que estava em andamento volta como "interrompido". **Nada recomeça sozinho:** é preciso clicar em "Continuar".
- **Durante a exportação:** aviso ao fechar a aba e Wake Lock quando houver suporte. **Não há processamento com o navegador fechado**, e a tela diz para manter a aba aberta.
- **Limites detectados:** WebCodecs (sem ele, a fila não começa), `deviceMemory` (≤ 4 GB → sugerir 720p), heap e cota de armazenamento, celular (UA-CH, user agent ou ponteiro grosso).
- **Travas antes de começar:** confirmação de direitos de uso, revisão de legendas marcadas, estimativa de tamanho contra o espaço livre (o menor entre a cota do workspace e a folga global).
- **Celular:** disponível só como **experimental, com aceite explícito**. Não houve teste em aparelho físico, então não declaramos compatibilidade.
- **OPFS avaliado e não usado:** cada arquivo vai para a Biblioteca assim que termina, então não há arquivos grandes acumulados no navegador. Gravar também em OPFS dobraria a escrita sem benefício. A detecção (`opfs`) fica registrada para um futuro modo offline.

## Medições (Chromium headless, desktop do ambiente de testes; upload falso que não guarda os arquivos)
| cenário | vídeos | tempo total | por vídeo | heap JS pico | heap início → após GC | RSS Chromium pico (Δ) | gerado | falhas |
|---|---|---|---|---|---|---|---|---|
| 4 s · origem 1080p · saída 1080p | 1 | 5.0 s | 5.0 s | 9 MB | 4 → 7 MB | 1252 MB (+799) | 3.0 MB | 0 |
| 4 s · origem 1080p · saída 1080p | 5 | 24.9 s | 5.0 s | 11 MB | 4 → 8 MB | 1284 MB (+820) | 14.9 MB | 0 |
| 4 s · origem 1080p · saída 1080p | 10 | 48.1 s | 4.8 s | 12 MB | 4 → 9 MB | 1311 MB (+845) | 29.8 MB | 0 |
| 20 s · origem 1080p · saída 1080p | 1 | 24.1 s | 24.1 s | 10 MB | 4 → 7 MB | 1339 MB (+878) | 14.5 MB | 0 |
| 20 s · origem 1080p · saída 1080p | 5 | 123.1 s | 24.6 s | 14 MB | 4 → 8 MB | 1370 MB (+905) | 72.4 MB | 0 |
| 20 s · origem 1080p · saída 1080p | 10 | 230.9 s | 23.1 s | 16 MB | 4 → 9 MB | 1398 MB (+931) | 144.7 MB | 0 |
| 20 s · origem 720×1280 · saída 720p | 1 | 8.0 s | 8.0 s | 11 MB | 4 → 7 MB | 1128 MB (+666) | 2.5 MB | 0 |
| 20 s · origem 720×1280 · saída 720p | 5 | 42.1 s | 8.4 s | 15 MB | 4 → 8 MB | 1157 MB (+692) | 12.7 MB | 0 |
| 20 s · origem 720×1280 · saída 720p | 10 | 96.6 s | 9.7 s | 19 MB | 4 → 9 MB | 1163 MB (+696) | 25.5 MB | 0 |
| 60 s · origem 1080p · saída 1080p | 3 | 203.5 s | 67.8 s | 13 MB | 4 → 8 MB | 1403 MB (+939) | 130.4 MB | 0 |

**Leitura dos números:**
- O heap de JavaScript volta a 7–9 MB depois da fila, com qualquer número de itens: não há acúmulo de arquivos.
- O RSS do Chromium cresce pouco de 1 para 10 vídeos: +59 MB (4 s/1080p), +59 MB (20 s/1080p), +35 MB (720p).
- **Ponto de atenção:** já com 1 vídeo, o pico de memória fica ~0,7–0,9 GB acima do repouso (decodificação + codificação 1080p). Esse custo é **por item** e não cresce com a fila, mas é alto para celulares de 2–4 GB. Por isso o celular segue experimental e o aviso recomenda 720p (−200 MB no pico).
- O tempo por vídeo é linear: 1080p ≈ 1,2× a duração; 720p ≈ 0,4–0,5× a duração.
- 60 s em 1080p gera ~43 MB, perto do limite de 50 MB. Acima disso a fila usa automaticamente a qualidade "média", como no Auto Clips.

**Sincronia áudio/vídeo**, medida na 1ª e na 3ª saída de uma fila de 3 (quadro branco × bipe, 15 marcas):
- item 1: Δ(bipe−quadro branco) em 15 marcas = 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0 ms; pior 0 ms
- item 3: Δ(bipe−quadro branco) em 15 marcas = 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0 ms; pior 0 ms

**Armazenamento e transferência na homologação** (4 itens, 720p, 1:1): 2,6 MB gerados e enviados, 4 downloads das origens (≈ 4,9 MB), 48,1 s no total.

## Homologação (workspace sintético `lote-v5-1-sintetico-05165c`)
- **Auto Clips real com kit e logotipo:**
  - vídeo sintético de 40 s com legenda SRT importada (recurso existente, sem transcrição paga);
  - kit "Kit Lote V5.1" com logotipo JPG;
  - 1 corte de 24,6 s exportado com marca-d'água (logo, canto inferior direito), status `ready`.
- **Edição em massa → "Exportar estes rascunhos em lote":** 2 rascunhos chegaram já marcados.
- **Fila real com 4 itens** (2 rascunhos + 2 cortes, kit, 1:1, 720p): 4/4 concluídos em 48,1 s, no máximo 1 em andamento.
  - Arquivo baixado: H.264, 720×720, 4 s, logotipo no canto.
  - Recarregar a página manteve a fila.
  - Nenhuma chamada de publicação.
- **Variante × vídeo do projeto** (após a correção, deploy `dpl_4WpPB5yX57BULKkiE3uqWsbTs8J4`):
  - com kit, o projeto manteve o vídeo anterior e o novo arquivo ficou só na Biblioteca;
  - sem kit, o projeto passou a apontar para o novo arquivo.
- **Tags:** a tag aparece na lista e nos detalhes.
- **Achado corrigido na homologação:** na 1ª versão, uma variante (kit/1:1) substituía o vídeo ligado ao projeto. Os 2 cortes do Auto Clips do workspace sintético ficaram apontando para a variante 1:1. Os vídeos anteriores continuam na Biblioteca; nada foi apagado.

## Custos
- **Desvio:** 1 chamada de IA paga (Groq `openai/gpt-oss-20b`, 902 tokens, **US$ 0,000201**), no workspace sintético. Causa: a opção "Analisar com IA" do Auto Clips vem marcada por padrão e o roteiro não a desmarcou. O roteiro foi corrigido (desmarca e aborta se continuar marcada) e as execuções seguintes não chamaram IA.
- **Total da rodada:** 1 chamada de IA, 0 transcrições pagas, 0 serviços contratados, 0 transações financeiras.

## Limites conhecidos
- Sem teste em celular físico: modo experimental com aceite explícito.
- Medições feitas num único desktop headless (CPU de servidor). Desktops fracos serão mais lentos, mas o perfil de memória deve se manter.
- A fila só roda com a aba aberta. Se o navegador for fechado, o item em andamento é perdido e volta como "interrompido".
- O estado da fila é por navegador (localStorage), não sincroniza entre aparelhos.
- O vídeo de origem na lixeira só é detectado com antecedência para o 1º clipe; os demais falham no próprio item, sem parar a fila.

## Rollback
- Promover `dpl_BZcHyvA2ehG2pVqAhgE4cGaAVXgE` (V5.0) no projeto `criaflow-demo`. Não há migration, nada a reverter no banco.
- No código: reverter o commit da V5.1. A rota `/create/export` e o item de menu saem juntos.
