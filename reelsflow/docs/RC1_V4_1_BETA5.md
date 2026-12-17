# RC1 V4.1 — Simulação de beta com 5 contas (A5)

**Status: BLOCKED — não executado.** Criar 5 contas descartáveis em homolog é alteração persistente; a regra desta etapa exige apresentar para aprovação antes. Nenhuma conta foi criada, nenhuma mensagem enviada, nenhuma publicação real.

## O que já existe como evidência parcial (não substitui a beta)
- Contas descartáveis A e B em homolog (rodadas anteriores): cadastro, login, workspace, isolamento A×B, exclusão de conta (B), Studio M3 em celular/desktop.
- Suítes automatizadas (§3 de `RC1_V4_1_AUDITORIA.md`) cobrem permissões e isolamento com papéis reais.

## Roteiro proposto (para aprovação)
Contas `beta1…beta5-<data>@exemplo.test` (domínio reservado, sem caixa real), senha gerada e guardada só no scratchpad.

| # | Perfil | Fluxo | Critério PASS |
|---|---|---|---|
| 1 | Owner desktop | cadastro → workspace → upload → Biblioteca → Studio (texto, cor) → exportar | MP4 na Biblioteca; nenhum erro de console |
| 2 | Editor convidado por 1 | aceitar convite → editar projeto de 1 → agendar com conta **simulada** | agendamento criado; nada publicado (conta simulada) |
| 3 | Viewer convidado por 1 | tentar editar/agendar/IA de criação | recusado na UI e no banco |
| 4 | Owner de outro workspace | tentar ler mídia/projeto de 1 por URL/ID | 404/recusa; nenhum dado |
| 5 | Owner celular (Pixel 7/iPhone 13) | upload → Studio → IA dentro da cota → cancelar/excluir conta | cota respeitada; conta 5 excluída e dados removidos |

IA: no máximo ~10 chamadas no total (custo estimado < US$ 0,01; sujeito à sua autorização, pois a chave Groq de homolog é real). Transcrição: desligada. Planos: só leitura de limites (sem Stripe em homolog). Limpeza: contas 1–4 excluídas ao final pelo fluxo do produto.

Severidade de falhas será registrada como Crítica/Alta/Média/Baixa com captura e passo de reprodução.

## Próxima ação
Aprovar a criação das 5 contas descartáveis em homolog (e o pequeno uso de IA) — de preferência **depois** da migration 44 em homolog, para a beta já rodar sobre a correção.
