# Creative Productivity V5.0 — auditoria prévia (somente leitura)

29/12/2026. Nenhuma funcionalidade implementada; nenhuma migration; nenhuma chamada paga. Fontes: código da branch
`claude/zellon-estabilizacao` (commit `ba7db55`), `docs/BACKLOG_CRIAFLOW.md` (sprint S5 "Produtividade"),
`docs/MASTER_BACKLOG.md` (P2-4, P2-6), `docs/ESPECIFICACOES_PROXIMAS.md` (§2–§4) e uma consulta de leitura na
homologação (extensões disponíveis).

## 1. Escopo: lacuna de definição

**Fato:** não existe documento que defina "Creative Productivity V5.0". O escopo abaixo é uma **inferência** a partir
dos itens de produtividade já registrados no backlog. Precisa de aprovação antes de qualquer implementação.

## 2. O que já existe (não reconstruir)

| Capacidade | Onde | Estado |
|---|---|---|
| Edição em massa, fase 1: até 10 vídeos → 1 rascunho do Studio por vídeo, com um preset (formato, cor, velocidade, legenda, idioma) | `packages/domain/src/studio/bulk.ts` (`BULK_MAX = 10`), `library/bulk-edit.tsx` | Feito; nada exporta nem publica sozinho |
| Planejamento em lote: distribui publicações e salva como PLANEJADO; nada vai à fila sem aprovação de admin | `create/batch/*`, migration 30 (`approval requires admin`) | Feito |
| Duplicar projeto do Studio, card editorial e Tela Dividida | RPCs `duplicate_studio_project`, `duplicate_editorial_card`, `duplicateSplitAction` | Feito |
| Busca na biblioteca | `lib/media.ts:68` — `ilike` só no **nome** | Parcial |
| Coleções, lixeira, duplicatas por SHA-256, ação em lote "adicionar à coleção" | Biblioteca | Feito |
| Aviso de conflito de horário no calendário | `calendar-view.tsx:256` | Feito |
| Modelos de publicação (espelhado/independente) | `templates/*` | Feito (são modelos de **publicação**, não de **edição**) |
| Atalhos no Studio: espaço, Delete, Ctrl/Cmd (desfazer/refazer), F, Esc | `editor.tsx:1644–1675` | Feito; sem tela de ajuda dos atalhos |
| Busca, favoritos e recentes em SFX, filtros, legendas, transições, animações | Creative Library V2/V3.1 | Feito |
| Legenda e silêncio inteligentes, zona segura por rede | V4/V4.1 | Feito (com as ressalvas da V4.1) |

## 3. Lacunas reais (candidatas à V5.0)

| # | Lacuna | Evidência | Valor | Dificuldade | Custo recorrente |
|---|---|---|---|---|---|
| P1 | **Estilo salvo da marca** (fonte, cores, legenda, marca d'água, zona segura) reaplicável em Studio, Auto Clips e edição em massa | `BulkPreset` só tem 6 campos; não há preset salvo no banco | Alto | Média (1 tabela com RLS por workspace + leitura nos 3 fluxos) | Zero |
| P2 | **Fila de exportação sequencial** para os rascunhos em massa, com progresso, cancelar e retomar | P2-6; hoje cada rascunho é exportado manualmente | Alto | Alta (memória do navegador; aba fechada interrompe) | Zero (exportação local) |
| P3 | **Transcrição em lote com custo e cota exibidos antes** de confirmar | P2-6; hoje o custo só aparece por vídeo | Médio | Média | **Sim — Groq por segundo**; precisa respeitar as cotas atuais |
| P4 | **Tags e busca além do nome** (nome original, legenda padrão, tags) | S5; `ilike("name")` | Médio | Baixa/média; `pg_trgm` 1.6 já instalado na homologação (verificado); `unaccent` disponível, não instalado | Zero |
| P5 | **Duplicar publicação e recorrência** no calendário | S5; nenhuma ocorrência no código | Médio | Média; recorrência gera publicações reais no futuro → **risco** | Zero |
| P6 | **"Usar transcrição salva"** consultada ao escolher o vídeo | `ESPECIFICACOES_PROXIMAS.md` §4 | Baixo/médio | Baixa | Zero (evita gasto) |
| P7 | Tela de ajuda dos atalhos + atalhos de corte (dividir, marcador) | Atalhos existem, sem tela de ajuda | Baixo | Baixa | Zero |

## 4. Riscos e pré-requisitos

1. **Memória (P2):** pico medido de 1256–1481 MB em 3 min a 1080p (`studio-long`); P2-4 (OPFS) não foi feito. Uma
   fila de 10 exportações sem P2-4 é viável só se for **estritamente sequencial**, e só depois de medir num celular
   real — o que ainda não foi feito.
2. **Custo de IA (P3):** transcrever 10 vídeos de 60 s ≈ 600 s ≈ US$ 0,0067 por lote, pelo preço de
   40 000 µ$/h. O teto da homologação (600 s total) já está em 595 s, então **não há como testar P3 na homologação
   sem aumentar a cota**. Isso exige uma autorização específica.
3. **Recorrência (P5):** cria publicações reais repetidas. Precisa passar pela aprovação de admin já existente, e não
   pode ser validada com publicação real (proibida hoje). Recomendo deixar P5 fora da V5.0.
4. **Isolamento:** P1 e P4 criam dados por workspace. Precisam de RLS, testes de banco de "outro workspace não lê" e
   migration com reversão (regras já vigentes).
5. **Compatibilidade:** um estilo salvo não pode alterar projetos existentes. Mesmo padrão do `balance` da V4.1:
   campo opcional, ausente = comportamento antigo.
6. **Dependências pendentes de versões anteriores:** validação autenticada dos editores (#17), celular real, voz
   humana (silêncio/VAD), aprovação auditiva dos SFX. Nenhuma bloqueia P1/P4/P6/P7; todas bloqueiam P2 em celular.

## 5. Proposta de escopo (para decisão, não implementado)

- **V5.0 (sem custo recorrente):** P1 estilo da marca, P4 tags e busca, P6 transcrição salva, P7 atalhos.
- **V5.1 (depois de medir a memória em celular real):** P2 fila sequencial.
- **Separado, com autorização de custo e cota:** P3 transcrição em lote.
- **Fora até a publicação real ser validada:** P5 recorrência.

Critérios de aceite propostos: projetos antigos idênticos (teste de compatibilidade); RLS testada entre workspaces;
domínio + e2e-render sem regressão; nada publicado ou agendado automaticamente; zero chamadas pagas nos testes de
P1/P4/P6/P7.
