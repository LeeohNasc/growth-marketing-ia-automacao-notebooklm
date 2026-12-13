# Testes SIMULADOS da IA (não usam o modelo real)

Provam o encanamento: rota, autenticação, isolamento, cotas, concorrência, tempo limite, falhas do provedor,
registro de tokens/custo, UI do Composer (desktop e mobile). **Não** provam qualidade, latência ou custo do modelo real.

1. Supabase local com as migrations (inclui `20261213000036_ai_usage.sql`).
2. Usuários `ai-editor@sim.local` (editor do workspace `AI_SIM_WS`), `ai-viewer@sim.local` (viewer do mesmo) e um
   workspace alheio `AI_SIM_WS_OTHER`; uma conta social de teste no workspace do editor.
3. `node fake-groq.cjs` (escuta só em 127.0.0.1:57100).
4. App: `GROQ_API_KEY=sim-not-a-real-key AI_PROVIDER_BASE_URL=http://127.0.0.1:57100/openai/v1 next start -p 3100`
   (o endereço alternativo só é aceito para localhost e fora de `VERCEL_ENV=production`).
5. `PW=<caminho de @playwright/test> PWFILE=<arquivo com a senha> OUT=<pasta de capturas> AI_SIM_WS=… AI_SIM_WS_OTHER=… AI_SIM_SLUG=… node ai-simulated.cjs`

O script altera `public.ai_settings` e apaga `public.ai_requests` do banco LOCAL (psql em 127.0.0.1:57022). Nunca aponte para homologação ou produção.

## Zellon Assistant (`assistant-simulated.cjs`, 90 verificações)

Mesmo preparo acima, com a migration `20261214000037_ai_assistant_actions.sql` aplicada e `ai-editor@sim.local` como
**owner** do workspace (necessário para as ações de nível C). Rodar com os mesmos envs:
`… node assistant-simulated.cjs`.

O `fake-groq.cjs` agora também:
- responde `GET /models` (os dois modelos ativos), usado pela verificação de disponibilidade;
- responde em streaming SSE quando `stream: true`: `TOOL:<nome> ARGS:<json>` na mensagem força uma chamada de ferramenta;
  sem isso, palavras-chave escolhem a ferramenta; depois do resultado da ferramenta devolve um texto `[SIMULADO]`;
  ferramenta não oferecida (ex.: viewer pedindo ação) gera texto "Ferramenta indisponível";
- envia `x_groq.usage` (900 entrada / 120 saída) e registra em `GET /log` o tamanho do corpo, das ferramentas e do prompt de sistema;
- modos via `GET /mode?m=ok|429|500|slow|slowstream|delay` para falhas e tempo limite.

Cobre: rota (origem, auth, corpo, limites), atalho de navegação sem modelo, ferramentas de leitura, isolamento entre
workspaces, viewer sem ferramentas de escrita, preparo → confirmação → execução verificada (B e C, `CONFIRMAR`, hash,
expiração, replay, cancelamento, outro usuário), falhas do provedor, tempo limite, cotas, concorrência e o widget
(desktop/mobile, histórico, Esc, "Usar no Composer", botão sem cobrir controles fixos).

**Resultado simulado não é evidência de funcionamento com o modelo real.**
