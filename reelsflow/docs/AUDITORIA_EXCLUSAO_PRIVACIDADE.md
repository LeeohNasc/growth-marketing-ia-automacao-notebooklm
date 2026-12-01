# Auditoria — exclusão de conta e Política de Privacidade (01/12/2026)

Escopo: código da `main` (`e77ef03`), testes em banco isolado (Postgres efêmero com as 13 migrations da `main`
e dados fictícios) e consultas **somente leitura** em produção. Nenhum dado real foi alterado.
Não é parecer jurídico: aponta divergências entre o texto publicado e o comportamento do sistema.

## 1. Como a exclusão de conta funciona hoje
1. Configurações → Excluir conta: o usuário confirma o e-mail (`app/account/actions.ts`).
2. O app chama `account_deletion_blockers()`. Bloqueia só workspaces em que o usuário é o **único proprietário e
   há outros membros**. Com bloqueio: mensagem no app; na Edge Function `delete-account`, **HTTP 409**
   `{error: "sole_owner", workspaces: [...]}`.
3. Sem bloqueio: `auth.admin.deleteUser` (pela função `delete-account`, que tem a chave de serviço injetada).
4. No banco: `profiles`, `workspace_members` e notificações caem em cascata; referências de autoria
   (`uploaded_by`, `created_by`, `invited_by`…) viram `null`.
5. Gatilhos: `guard_last_owner` recusa a exclusão se o usuário ainda for o último proprietário de um workspace
   com membros (segunda barreira); `cleanup_empty_workspace` apaga o workspace quando sai o último membro;
   a exclusão do workspace apaga em cascata mídias, contas sociais, agendamentos, campanhas e cards e põe o
   prefixo de arquivos na fila `storage_gc`.
6. O worker (`worker-tick`, a cada minuto) processa `storage_gc` e remove os arquivos do Storage.

## 2. Testes executados (banco isolado, dados fictícios)
Arquivo: `apps/worker/test/account-deletion-audit.test.ts` — **6/6 aprovados**.

| Cenário | Resultado |
|---|---|
| A. Único membro do workspace | workspace, mídias, conta social (Zernio), agendamentos e perfil apagados; prefixo na fila; o worker removeu os arquivos e marcou a fila como concluída |
| B. Único proprietário com outros membros | bloqueio retornado (função → 409); exclusão direta recusada pelo banco ("at least one owner"); usuário preservado |
| C. Membro não proprietário | sai do workspace, que continua; vídeos enviados por ele ficam no workspace sem autor |
| D. Coproprietário | sem bloqueio; workspace continua com o outro proprietário |
| E. Inventário do que permanece | convite aceito **mantém o e-mail** da pessoa excluída no workspace de terceiros; auditoria guarda o identificador (UUID) do autor, sem chave estrangeira |
| F. Exclusão de um vídeo | some da Biblioteca na hora; o arquivo só é agendado para remoção **após 30 dias** (janela para desfazer) |

**Produção (somente leitura, 01/12):** 0 workspaces sem membros, 0 limpezas de arquivos pendentes ou com erro,
0 arquivos sem workspace, 1 remoção de vídeo agendada (janela de 30 dias), 1 conta Instagram via Zernio.

Não testado: a chamada HTTP real à função `delete-account` (exige usuário autenticado; o 409 foi verificado pela
lógica e pela RPC) e a remoção no Storage real (testada com o adaptador local, mesma interface).

## 3. Matriz de problemas
Gravidade: **Alta** = promessa pública falsa ou dado de terceiros retido sem controle; **Média** = divergência
que precisa de ajuste de texto ou código; **Baixa** = precisão/clareza.

| # | Tema | Política diz | Sistema faz (evidência) | Gravidade | Correção proposta |
|---|---|---|---|---|---|
| 1 | Zernio | não menciona | conecta e publica todas as contas reais; recebe vídeo, legenda e agenda; guarda a autorização da rede social | **Alta** | incluir a Zernio como operadora, com finalidade e dados compartilhados |
| 2 | Desconexão na Zernio | "desconectar contas a qualquer momento" | remover/desconectar a conta, o workspace ou a conta do ReelsFlow só altera o banco; `ZernioClient.disconnectAccount` **nunca é chamado**; a autorização continua na Zernio | **Alta** | **correção preparada em PR separado** (fila durável + worker + alertas); enquanto não implantada, procedimento manual documentado |
| 3 | Exportação | "exportar seus dados" | não existe função de exportação | **Alta** | implementar exportação simples (JSON/CSV + links de vídeos) ou atender por pedido ao contato, e ajustar o texto |
| 4 | Exclusão pela Meta (seção 7) | descreve o fluxo como ativo | callback sem aplicativo Meta; responde 503 | **Alta** | remover a seção ou marcá-la como aplicável só à integração direta futura |
| 5 | Retenção de tentativas e auditoria | 180 dias / 1 ano | não há rotina de limpeza: ficam **indefinidamente** | Média | criar limpeza agendada (pg_cron) ou ajustar os prazos declarados |
| 6 | Vídeos excluídos | "removidos definitivamente em até 30 dias" | arquivo removido **após** 30 dias (janela de desfazer) + até 1 min do worker | Média | texto: "mantidos por 30 dias para desfazer e removidos em seguida" |
| 7 | Dados da Meta (seções 1 e 2) | tokens da Meta criptografados; permissões `pages_*`, `instagram_*` | 0 tokens da Meta; o ReelsFlow não pede essas permissões hoje | Média | mover para "integração direta (futura)" |
| 8 | E-mail em convites | — | convite aceito mantém o e-mail após a exclusão da conta | Média | anonimizar `email` de convites aceitos/expirados do usuário excluído (ou ao aceitar) |
| 9 | Auditoria | — | guarda o UUID do autor após a exclusão (pseudônimo, sem nome/e-mail) | Baixa | declarar na política (registro de segurança) com prazo |
| 10 | Operadores | "monitoramento de erros"; lista "a definir" | nenhum serviço de monitoramento integrado; operadores reais: Supabase (sa-east-1), Vercel, Zernio; Stripe e Resend preparados, não ativos em produção | Média | listar os operadores efetivos e os condicionais |
| 11 | Identificação | controlador, DPO, contato "a definir" | — | **Alta** (antes de operação comercial) | preencher com dados reais da empresa (responsável: você); encarregado: ver seção 5 |
| 12 | Vídeos de membro excluído | — | ficam no workspace (pertencem ao workspace) sem autor | Baixa | declarar: conteúdo enviado a um workspace pertence ao workspace |

## 4. Proposta priorizada
**P0 — antes de operação comercial (texto, sem risco técnico)**
1. Publicar a política revisada (rascunho em `POLITICA_PRIVACIDADE_RASCUNHO.md`) após revisão jurídica,
   com dados reais da empresa (#1, #3 texto, #4, #6, #7, #10, #11).

**P1 — código, baixo risco, com testes**
2. Desconectar na Zernio ao remover/desconectar conta e ao excluir workspace/conta (#2). Teste: cliente Zernio
   simulado recebe `DELETE /accounts/{id}`; falha na Zernio não impede a exclusão local, mas gera alerta.
3. Limpeza agendada de tentativas (180 d) e auditoria (1 ano), ou prazos declarados conforme decisão (#5).
4. Anonimizar e-mails de convites do usuário excluído (#8).

**P2 — funcionalidade**
5. Exportação de dados da conta (#3), se o texto mantiver a promessa.

Cada item de código exige autorização própria (migration e/ou mudança no worker).

## 5. Encarregado (DPO): dispensa para agente de pequeno porte — avaliação, sem conclusão
**Norma:** Resolução CD/ANPD nº 2/2022 (regulamento para agentes de tratamento de pequeno porte).
- **Fato (texto da norma, art. 11):** agentes de tratamento de pequeno porte não são obrigados a indicar
  encarregado; quem não indicar **deve disponibilizar canal de comunicação** para os titulares exercerem seus
  direitos e para a ANPD (§1º). Indicar voluntariamente conta como boa prática de governança (§2º).
- **Fato (art. 3º):** o tratamento diferenciado **não se aplica** a quem realiza tratamento de alto risco, entre
  outras exceções; a ANPD pode orientar a avaliação de alto risco. A dispensa não isenta das demais obrigações da
  LGPD (art. 6º) e a ANPD pode exigir as obrigações dispensadas (art. 16).
- **Não verificado:** o texto integral e atual do art. 3º (critérios de porte e de alto risco) e eventuais
  normas posteriores sobre o encarregado (há referência a uma Resolução CD/ANPD nº 18) — revisar com o jurídico.

**O que precisa ser confirmado pela empresa (não presumido aqui):**
1. Enquadramento formal (ex.: microempresa, empresa de pequeno porte ou startup, conforme a norma) e ausência
   das exclusões de porte/grupo econômico previstas.
2. Se o tratamento do ReelsFlow é de alto risco pelos critérios da norma. Elementos para a análise: escala
   (número de usuários e de titulares cujos dados aparecem nos vídeos), uso de tecnologia emergente, decisões
   automatizadas, dados sensíveis ou de crianças/adolescentes **nos vídeos enviados pelos clientes** (o sistema
   não controla esse conteúdo).
3. Se a dispensa for aplicável: publicar o **canal de comunicação** na política (o texto atual deixa "contato a
   definir") — isso é obrigatório mesmo com a dispensa.

## 6. Situação da correção da Zernio
PR separado prepara: fila durável de desconexão preenchida **antes** da exclusão em cascata (gatilhos em
`social_accounts`), proteção contra contas compartilhadas, processamento idempotente pelo worker com
retentativas e alerta operacional ao esgotar as tentativas. Testado só com dados fictícios e conector simulado.
