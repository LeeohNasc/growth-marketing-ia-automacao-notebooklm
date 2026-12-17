# CriaFlow: redesign de UX/UI

Branch: `claude/criaflow-ux-redesign`. Só interface: **nenhuma migration, segredo, Stripe ou dado de produção foi alterado.**
Depende de #22 (tela dividida), #23 (resultados) e #24 (marca), incorporados por merge na base desta branch.

## Como ver

```bash
cd reelsflow
bash scripts/ux/ambiente-ux.sh          # Supabase LOCAL isolado + dados fictícios + app em http://127.0.0.1:3200
# login: ux-dono@exemplo.test (workspace cheio) ou ux-vazio@exemplo.test (estados vazios); senha no arquivo env do ambiente
node scripts/ux/tour.cjs saida 1440,390 light,dark   # capturas + rolagem horizontal + erros JS + axe (WCAG 2.2 AA)
bash scripts/ux/ambiente-ux.sh parar
```

O seed (`scripts/ux/seed-ux.sql`) recusa rodar em banco que tenha usuário fora de `@exemplo.test`.

## O que mudou

### Fundação (design system)
- **Tokens semânticos** em `app/globals.css` para claro e escuro: superfícies, texto, primária (coral da marca), sucesso, aviso, erro, informação, bordas, foco, gráficos, sombras, raios e movimento. Tipografia Inter Variable local com escala nomeada (`text-display`, `text-page-title`, `text-section-title`, `text-eyebrow`, `text-metric`).
- **Foco em azul** (antes coral): o anel de foco não se confunde mais com erro nem com a cor da marca.
- **"Em andamento" em azul**: antes coral, quase igual a "Falha".
- **Tema** claro, escuro ou do sistema, salvo no navegador (`criaflow-theme`).
- **Componentes novos**: Tabs, Tooltip, Dialog, Confirmação acessível (`useConfirm`), Toast, Skeleton, Table, PageHeader, EmptyState/ErrorState e StatCard. Foram revisados Button, Badge (com `dot`), Input/Textarea/Select, Card, Alert e DropdownMenu.
- Os **14 `window.confirm`** viraram diálogo acessível: o foco abre no botão seguro e Esc cancela.

### Navegação
- **10 áreas** em dois grupos (Conteúdo / Workspace), com ícones consistentes e estado ativo evidente.
- **Barra lateral recolhível**: a escolha fica num cookie, e o servidor já renderiza no estado certo.
- **Cabeçalho** com trilha (workspace › área › seção) e um único "Criar publicação". Sem notificações ou indicadores falsos.

### Telas
| Área | Mudança principal |
|---|---|
| Visão geral | StatCards com dados reais, barras da semana na cor de dados, sem botão duplicado |
| Publicação rápida | **Prévia por rede**: avatar, nome e @ lado a lado, legenda acima da mídia, área 9:16 estável e rótulo "prévia aproximada". Conta identificada por nome · rede · @. Miniaturas na lista |
| Calendário | Cartões não vazam da célula, grade em card, título com caixa correta, destino de arraste em azul |
| Fila | Atalhos por situação, "Ver na rede" no lugar do ID cru, título "Fila de publicação" |
| Contas conectadas | Lista primeiro, linha compacta, ações secundárias em menu com confirmação, permissões só quando faltam, link para limites do plano |
| Assinatura | Medidores honestos: azul normal, âmbar a partir de 80%, vermelho só acima do limite |
| Configurações | Índice de seções e atalhos para Perfil/segurança, Privacidade, Integrações e Assinatura |
| Minha conta | Seção Preferências (tema) e âncora de Privacidade e dados |
| Editores | Modelos lado a lado e estados vazios com orientação |
| Landing | Hero, ilustração da interface (exemplos genéricos), benefícios, 8 recursos existentes, como funciona, planos **sem preço** (não há tabela definida), FAQ, CTA, rodapé e SEO |

### Correções gerais
- Regiões roláveis com `position: relative`: um texto `sr-only` dentro de tabela escapava do contêiner e gerava rolagem horizontal no celular.
- Contraste AA: vermelho de erro mais escuro no tema claro, rótulos da barra lateral e selos de status.

## Validação

| Verificação | Resultado |
|---|---|
| Tour visual: 25 rotas × 2 larguras (1440/390) × 2 temas | **100/100**: HTTP 200, sem rolagem horizontal, sem erro JS, **axe 0 violações** |
| Typecheck (todos os pacotes) | ok |
| Lint | ok |
| Testes domain + connectors + scripts | 122 + 79 + 3 ok |
| E2E web (desktop + mobile) | 82 ok, 4 ignorados (por design) |
| E2E de renderização dos editores | ver seção do PR |
| `next build` | ok |

Capturas em `docs/ux-redesign/capturas/`.

## O que ainda depende de backend, API ou decisão

1. **Preços e planos pagos**: sem tabela comercial definida. A landing e a Assinatura dizem isso em vez de inventar.
2. **Prévias**: mostram a mídia como miniatura. A reprodução do vídeo dentro da prévia e a variação de corte de cada app não foram implementadas.
3. **Marca d'água com @**: existe só no Card Editorial (vai para o arquivo final). A Publicação rápida não aplica marca d'água.
4. **Editor de vídeo**: tela dividida com proporção, enquadramento (zoom e posição), trechos, áudio e exportação já funciona. **Não existem** timeline multipista, legendas automáticas (tarefa pendente) nem edição em massa, e por isso não há botões para eles.
5. **Calendário**: não filtra por rede (filtra por situação, campanha e conta). Também falta visão de conflito agregada; o conflito só é avisado ao reagendar.
6. **Resultados**: não filtram por rede e não comparam períodos. As métricas dependem do plano da Zernio incluir a permissão de métricas.
7. **Contas**: "última sincronização" de cada conta não é exibida; o dado existe em `metrics_sync_state`, mas ainda não chega à tela. TikTok e YouTube não têm conexão direta (passam pela Zernio).
8. **Publicação imediata** ("publicar agora"): o fluxo é sempre agendado, com no mínimo 10 minutos de antecedência.
9. **Roteiros de homologação antigos** (`test-homolog/ux.cjs`, `nav-bench.cjs`): validam a navegação antiga de 5 áreas e estão marcados como obsoletos. O substituto é `scripts/ux/tour.cjs`.
