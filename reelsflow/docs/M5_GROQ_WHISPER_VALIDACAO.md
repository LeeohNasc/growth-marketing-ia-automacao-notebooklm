# M5 — Validação Groq Whisper (documentação) e rota de transcrição

Nenhuma chamada à Groq foi feita. Fontes oficiais lidas em 15/12/2026: console.groq.com/docs/speech-to-text, console.groq.com/docs/rate-limits, groq.com/pricing. Console autorizado da conta: **não acessado** (sem credencial; limites efetivos da conta **não confirmados**).

## B2 — Documentação × implementação

| Item | Documentado | Nossa implementação | Status |
|---|---|---|---|
| Modelos | whisper-large-v3-turbo, whisper-large-v3 ("multilingual"); sem aviso de descontinuação | `whisper-large-v3-turbo` | PASS |
| Endpoint | `https://api.groq.com/openai/v1/audio/transcriptions` | base configurável, padrão este | PASS |
| Formatos | flac, mp3, mp4, mpeg, mpga, m4a, ogg, wav, webm | mesma lista; `.mov` recusado antes de reservar | PASS |
| Tamanho | 25 MB (free), 100 MB (dev); anexo 25 MB, maior via `url` | 24 MB | PASS |
| Mínimo cobrado | 10 s por pedido | `min_billed_seconds = 10` | PASS |
| Preço | turbo **US$ 0,04/h**; v3 US$ 0,111/h (página speech-to-text; a página de preços não lista Whisper) | `price_micros_per_hour` turbo | PASS |
| Timestamps | `verbose_json`; granularidade `segment`/`word` (palavra exige verbose_json; há um comentário contraditório no exemplo da própria doc) | `verbose_json`, segmentos | PASS (palavra: não usado ainda) |
| Idiomas | "multilingual", códigos ISO-639-1; **PT/EN/ES não citados nominalmente** | `pt`, `en`, `es` | Hipótese razoável (Whisper é multilíngue), **não confirmado nominalmente** |
| Limites (tabela da doc) | RPM 10, RPD 100, ASH 1.800 s, ASD 7.200 s por modelo; **por organização**; a doc não deixa claro se a tabela é do plano Free ou Developer | teto total 600 s; RPM global e por usuário menores | PASS com folga; **limite efetivo da conta: não verificado** |

## B3 — Segurança da rota `POST /api/studio/transcribe`
| Controle | Status |
|---|---|
| Duas chaves: `TRANSCRIBE_ENABLED=1` + `enabled=true` no banco | PASS (ambas desligadas em homolog) |
| Sessão + mesma origem; corpo ≤ 4 KB; UUIDs e idioma validados | PASS |
| Mídia lida com a sessão do usuário (RLS) e do Storage pelo caminho registrado no banco (o navegador não envia áudio) | PASS |
| SHA-256 dos bytes = `media_assets.sha256` (senão recusa, nada enviado) | PASS (teste) |
| Duração/tamanho/formato antes de reservar | PASS |
| Provedor sem nova tentativa; tempo limite 45 s | PASS (teste de timeout novo) |
| Cache isolado por workspace | PASS |
| **Consumir cota sem transcrever** | **FAIL → corrigido localmente (mig 44)**: a rota em si não permitia, mas a RPC `transcribe_begin` era chamável direto pela API REST |

## Autenticação com privilégios mínimos (pedido do M5)
Proposta implementada **localmente** (migration 44 + `lib/ai/server-key.ts`), sem `service_role`:
- o banco exige **as duas coisas**: sessão do usuário (papel de editor, RLS, `auth.uid()`) **e** a chave do servidor `AI_SERVER_KEY` (conferida por hash; o valor não fica no banco);
- `transcribe_finish` usa `auth.uid()` como dono do job — o servidor não informa mais o usuário, e a rota **não usa mais o cliente admin** (o teste de rota falha se tentar);
- a chave não abre nenhuma tabela: vazada, permite só o que o próprio usuário logado já poderia fazer pela rota, ainda limitado pelas cotas;
- rotação: atualizar o hash em `app.server_keys` + a env na Vercel (janela curta de falha fechada).

Alternativas descartadas: `service_role` na rota (privilégio total sobre o banco — excessivo); Edge Function com segredo próprio (mais uma peça de deploy sem ganho de isolamento aqui); JWT assinado por pedido (mais complexo; possível evolução).

## B4 — Testes com Groq simulada (servidor HTTP local, `TRANSCRIBE_ENABLED` desligado fora do teste)
| Caso pedido | Teste | Status |
|---|---|---|
| Sucesso | fluxo completo (bytes exatos, cache) | PASS |
| 429 | provedor 429 e 500 | PASS |
| Timeout | tempo limite (provedor não responde; limite reduzido por env no teste) | PASS (novo) |
| Queda de conexão | conexão cai sem resposta | PASS (novo) |
| Arquivo incompatível | `.mov` e > 24 MB | PASS |
| Mídia ausente | arquivo ausente no Storage | PASS (novo) |
| Sem permissão | sem sessão, viewer, de fora | PASS |
| Concorrência | 4 pedidos simultâneos → 1 no provedor | PASS (novo) |
| Cache existente | 2ª chamada sem custo | PASS |
| Teto 600 s | 595+10 e 600/600 | PASS (1 novo) |
| Resposta inválida | mais longa que a mídia / malformada | PASS |
| Sem chave / chave errada | not_configured; recusa no banco | PASS (2 novos) |

Total: 16/16 com a migration 44 local.

## B5 — Legendas longas × limite de 60 KB do StudioConfig (proposta, **sem migration criada**)
Estimativa (inferência): 10 min de fala ≈ 1.500 palavras; com tempo por palavra ≈ 35–45 KB só de legenda — não cabe com folga no `config` (60 KB) junto de clipes, textos e cor.

Desenho proposto:
1. **Transcrição bruta** continua em `studio_transcripts` (já existe, cache por mídia/versão/idioma; compartilhada entre projetos).
2. **Faixa de legenda editada** em tabela nova `studio_caption_tracks` (projeto, transcrição de origem, idioma, `cues` compactos `[[ini_ms, fim_ms, "texto", [palavras…]]]`, `style` jsonb, versão para concorrência otimista, limite ~512 KB, RLS = do projeto).
3. O `StudioConfig` guarda só **referência** (`captionTrackId`, preset de estilo, deslocamento) — poucos bytes.
4. **Sincronia após cortes:** as legendas ficam ancoradas no **tempo da mídia**, não da timeline. A prévia e o render mapeiam mídia→timeline pelos `in/out` dos clipes; trecho cortado some sozinho, sem reescrever a faixa.
5. **Exportação com legenda gravada:** mesmo motor de desenho do M3 (`drawTexts`), com os mesmos testes de paridade prévia×MP4.

Impactos: 1 migration nova (tabela + RLS + RPC de gravação com limite de tamanho), rollback simples (tabela isolada), nenhuma mudança na 43. Só será criada após sua aprovação do desenho.
