# Especificações técnicas — próximas melhorias (22/12/2026)

> **Status: especificação, NÃO iniciada.** Nenhuma delas começa antes de concluir a validação funcional da versão atual
> na homologação (ETAPA 3, depende da conta demo). Base de código: `claude/zellon-estabilizacao`.
> Dificuldade: B (baixa, ≤ 1 dia), M (média, 2–4 dias), A (alta, ≥ 1 semana). Estimativas são hipóteses, não medições.

## Ordem recomendada
1. **4 — Botão "Usar transcrição salva"** (B, risco baixo, ganho imediato de clareza).
2. **1 — Legendas na Tela Dividida** (M; reaproveita motor de legendas do Studio).
3. **3 — Memória na exportação** (M/A; pré-requisito prático para vídeos longos e para a 5).
4. **2 — Edição em massa** (A; depende de 3 para não multiplicar o pico de memória).
5. **5 — Processamento em segundo plano** (A; muda arquitetura e custo de infraestrutura — exige sua decisão).

---

## 1. Legendas automáticas na Tela Dividida — **M**
**Hoje (fato):** o Studio já gera, edita e queima legendas (`lib/studio/caption-draw.ts`, `captionAt`, `captionsOnTimeline`
em `lib/studio/render.ts`); a Tela Dividida (`lib/split/render.ts`, `create/split/[id]/editor.tsx`) não tem legendas.
**Proposta:** nova aba "Legendas" no editor da Tela Dividida; fonte de áudio escolhível (vídeo de cima ou de baixo);
transcrição via fluxo existente (`transcribe_begin/finish`) ou reuso de `studio_transcripts`; mesmos estilos do Studio;
posição padrão na faixa central (divisa) com ajuste; queima no `split/render.ts` reutilizando `drawCaptions`.
**Dados:** adicionar `captions` ao JSON de configuração do projeto split (sem migration se o campo for JSON existente;
**verificar** — se exigir coluna nova, migration aditiva com rollback).
**Dependências:** transcrição Groq (cota de homologação), `caption-draw.ts`.
**Riscos:** legenda sobre a divisa cobrir rosto/conteúdo; dessincronia se o trecho do vídeo de origem tiver corte
(precisa mapear tempo de origem → tempo do projeto); custo de IA se transcrever os dois vídeos.
**Aceite:** legenda aparece na prévia e no MP4 exportado no mesmo tempo (±1 quadro); trocar a fonte de áudio troca o
texto; reuso de transcrição salva não chama a API; E2E no harness `e2e-render` cobrindo prévia × exportação (SSIM ≥ 0,98
no quadro com legenda); sem regressão nas 11 verificações atuais da Tela Dividida.

## 2. Edição em massa de vídeos — **A**
**Hoje (fato):** a Biblioteca só tem ação em lote de "adicionar à coleção". Não há aplicação de preset a N vídeos.
**Proposta (fase 1, escopo fechado):** selecionar até 10 vídeos na Biblioteca → aplicar **um preset** (formato 9:16,
estilo de legenda, marca d'água/logo, trilha) → gera N projetos Studio em rascunho (não exporta automaticamente).
Exportação em fila **sequencial** no navegador, com progresso por item, cancelar e retomar.
**Dependências:** 3 (memória), preset serializável a partir da config do Studio, cotas de transcrição se o preset
incluir legenda automática.
**Riscos:** pico de memória × N (por isso sequencial e após 3); consumo de cota de IA em massa (exibir custo/cota antes
de confirmar); aba fechada interrompe a fila (deixar claro; a 5 resolve depois); limite de 50 MB por arquivo.
**Aceite:** 10 vídeos → 10 rascunhos idênticos ao preset; fila exporta um por vez sem passar o pico de memória de uma
exportação única (+10%); falha em um item não para os outros; nada é publicado ou agendado automaticamente.

## 3. Otimização de memória na exportação — **M/A**
**Hoje (medido, `studio-long`):** pico de RSS 1256–1481 MB em 3 min 1080p; o MP4 é montado inteiro em memória
(`BufferTarget` + `fastStart: "in-memory"` em `lib/studio/render.ts:159`, mesmo padrão em `split/render.ts`).
**Proposta:** (a) `StreamTarget` gravando em OPFS (`navigator.storage.getDirectory()`) em pedaços, com `fastStart`
por fragmentos/moov no fim; (b) liberar `VideoFrame`/`AudioData` imediatamente (`close()`) e limitar a fila do encoder
(`encodeQueueSize`); (c) upload direto do arquivo OPFS (sem `Blob` intermediário); fallback atual quando OPFS não existir.
**Riscos:** compatibilidade de MP4 sem fast start em alguns players/redes (validar Instagram/TikTok com o arquivo real);
Safari/OPFS; regressão de sincronia.
**Aceite:** mesmo teste `studio-long` com pico ≤ 800 MB (meta; **hipótese** a confirmar no primeiro protótipo);
SSIM ≥ 0,989 e cortes exatos mantidos; sync ≤ 16 ms; arquivo toca no Chrome, Safari e é aceito no upload de 50 MB.

## 4. "Usar transcrição salva" — melhor experiência — **B**
**Hoje (fato, `auto-clips.tsx:236`):** o botão fica sempre ativo; só ao clicar descobre se existe transcrição e, se não
houver, mostra erro. Na homologação isso já gerou clique sem efeito.
**Proposta:** consultar `studio_transcripts` ao escolher o vídeo (mesma query, sem custo de IA); mostrar o botão como
"Usar transcrição salva (idioma, data, N trechos)" quando existir e esconder/desabilitar com dica quando não existir;
se existir, sugerir como ação primária e "Transcrever de novo" como secundária.
**Riscos:** corrida ao trocar de vídeo (usar o `epoch` já existente); RLS já limita ao workspace.
**Aceite:** com transcrição salva, o rótulo mostra os metadados e um clique carrega sem chamada à API; sem transcrição,
o botão não aparece como ação disponível; trocar de vídeo atualiza o estado sem mostrar dado do vídeo anterior; E2E.

## 5. Processamento de mídia em segundo plano — **A (exige decisão)**
**Hoje (fato):** exportação de Studio/Tela Dividida/Card roda no navegador (WebCodecs); o worker
(`apps/worker`: `probe`, `purge`, `media/mp4.ts`, ffmpeg) só analisa e faz manutenção. Fechar a aba interrompe a exportação.
**Opções:** (A) exportação no worker com ffmpeg a partir da config do projeto — fecha a aba sem perder, mas exige
reimplementar o compositor (legendas, keyframes, transições) no servidor e **aumenta custo de CPU/infra**; (B) manter no
navegador com Service Worker + OPFS para retomar após recarregar (sem custo novo, não sobrevive a fechar o navegador).
**Recomendação:** B primeiro (sem custo, depende de 3); A só com decisão de orçamento e plano de infraestrutura.
**Riscos:** A: divergência visual navegador × servidor (dois motores), custo; B: limites do navegador.
**Aceite (B):** recarregar a página durante a exportação retoma do último quadro confirmado ou recomeça sem corromper
o projeto; status visível na Biblioteca; nenhum arquivo parcial publicado.
