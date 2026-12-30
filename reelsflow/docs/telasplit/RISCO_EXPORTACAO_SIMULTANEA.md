# Risco residual: exportações simultâneas da Tela Dividida em dispositivos diferentes

**Situação:** CORRIGIDO na homologação em 27/12/2026 (migration 62, rodada 20). O histórico abaixo fica como registro.

## Correção aplicada (rodada 20)
- Concessão por navegador (`render_lease`). Vale 120 s e é renovada a cada 20 s por `renew_split_render`. Outro dispositivo recebe 55P03 e vê "Este projeto já está sendo exportado em outro dispositivo…".
- Uma falha normal libera na hora. Uma aba fechada ou travada expira sozinha em até 2 min, então não há bloqueio permanente.
- Um erro atrasado de outro dispositivo não derruba a exportação em andamento.
- Reversão: `supabase/rollback/20270108_rollback_migration_62.sql`. Testada no local; restaura a função original com md5 idêntico (`55c0787a…`).
- **Limite:** renderizações acima de 2 min em aba em segundo plano dependem de o navegador manter o timer a pelo menos 1×/min (Chrome mantém). Se ele parar, a concessão expira e outro dispositivo pode começar. O efeito volta a ser só uma cópia extra, nunca perda de dados.

---

**Situação anterior (27/12/2026):** aceito temporariamente.

## O que está coberto hoje
- **Mesmo navegador, várias abas:** trava `navigator.locks` por projeto. A segunda aba recebe "Este projeto já está sendo exportado em outra aba."
- **Sem alterações desde a última exportação (rodada 19):**
  - mesmo dispositivo: o botão "Gerar vídeo final" fica desabilitado;
  - ao reabrir em qualquer dispositivo: o estado do servidor (`render_status` em verificação ou pronto) também bloqueia, porque o banco volta o projeto para `draft` quando a configuração ou os vídeos mudam.

## O que NÃO está coberto
| Cenário | Efeito |
|---|---|
| Dois dispositivos (ou dois navegadores) com o mesmo projeto aberto clicam em "Gerar vídeo final" quase ao mesmo tempo, antes de qualquer um terminar | Duas mídias iguais na Biblioteca e, no projeto, vale a última a terminar. Não há perda de dados nem vazamento entre workspaces. |

- **Causa:** `public.set_split_render_state` aceita "renderizando" quando o projeto já está "renderizando".
- **Probabilidade:** baixa, porque exige a mesma conta ou equipe agindo em paralelo.
- **Impacto:** armazenamento e cota de arquivos duplicados.

## Correção proposta (exige aprovação: banco)
1. **Recusar a mudança no RPC.** `set_split_render_state(p, 'rendering')` passa a recusar quando `render_status = 'rendering'` e `render_started_at` é recente, pela mesma janela que `isStaleStudioRender` usa para considerar a exportação interrompida.
2. **Mensagem na interface:** "Este projeto já está sendo exportado em outro dispositivo."
3. **Migration nova** com validação e reversão (`create or replace` da versão anterior).
4. **Testes:**
   - teste de banco: duas chamadas seguidas; a segunda é recusada;
   - teste de banco: chamada depois da janela de abandono é aceita;
   - e2e da mensagem.

**Custo:** baixo (uma função SQL e uma mensagem). Sem custo de infraestrutura.
