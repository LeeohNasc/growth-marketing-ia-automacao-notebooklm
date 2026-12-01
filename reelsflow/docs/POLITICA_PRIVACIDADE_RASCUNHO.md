# Rascunho — Política de Privacidade do ReelsFlow (para revisão jurídica)

> **Status:** rascunho técnico, não publicado. Descreve o comportamento do sistema em 01/12/2026.
> Não é parecer jurídico e não declara conformidade com a LGPD. Os campos entre colchetes **devem ser
> preenchidos pela empresa** e o texto final, revisado por profissional habilitado.
> Itens marcados ⚙️ dependem de correções técnicas listadas em `AUDITORIA_EXCLUSAO_PRIVACIDADE.md`.

---

**Última atualização:** [data]

Esta política explica como o ReelsFlow trata dados pessoais ao oferecer organização, agendamento e publicação
de vídeos em redes sociais, nos termos da Lei nº 13.709/2018 (LGPD).

**Controlador:** [razão social], CNPJ [número], [endereço].
**Encarregado (DPO):** [nome e e-mail — ou, se a empresa se enquadrar como agente de tratamento de pequeno porte
e a dispensa da Resolução CD/ANPD nº 2/2022 for confirmada pelo jurídico, remover esta linha].
**Canal de comunicação com os titulares e a ANPD (obrigatório mesmo com a dispensa):** [e-mail ou formulário].

## 1. Dados que tratamos
- **Cadastro:** nome, e-mail, senha (guardada apenas como hash pelo provedor de autenticação), fuso horário.
- **Conteúdo enviado por você:** vídeos, imagens, legendas, hashtags e metadados técnicos dos arquivos
  (duração, resolução, formato).
- **Contas de redes sociais conectadas:** nome de exibição, nome de usuário e identificadores da conta
  fornecidos pelo nosso provedor de publicação (Zernio). **O ReelsFlow não armazena senhas nem tokens de acesso
  das redes sociais**: a autorização fica com a Zernio (seção 4).
- **Registros operacionais:** agendamentos, histórico de publicações, tentativas, erros e registros de
  auditoria de ações no workspace.

## 2. Finalidades e bases legais
- Prestar o serviço contratado (execução de contrato): armazenar seu conteúdo, agendar e publicar.
- Conectar suas contas de redes sociais (consentimento, revogável a qualquer momento).
- Segurança, prevenção a fraudes e auditoria (legítimo interesse).
- [Cobrança — quando os planos pagos forem ativados: execução de contrato.]

Não vendemos dados, não usamos seus dados para publicidade e não acessamos mensagens privadas.

## 3. Como a publicação funciona
Quando você conecta uma conta, a autorização é concedida pela rede social à **Zernio**, que publica em nome do
ReelsFlow. Ao agendar, enviamos à Zernio o vídeo (por link temporário), a legenda e o horário. As redes sociais
tratam o conteúdo publicado conforme as políticas delas.

## 4. Compartilhamento com operadores
| Operador | Finalidade | Dados | Localização |
|---|---|---|---|
| Supabase | banco de dados, autenticação e armazenamento de arquivos | todos os dados da conta e do conteúdo | São Paulo (sa-east-1) |
| Vercel | hospedagem da aplicação | dados trafegados nas requisições | [confirmar: execução em São Paulo (gru1); empresa nos EUA] |
| Zernio | conexão e publicação nas redes sociais | autorização das contas, vídeos, legendas, horários | [confirmar país e cláusulas de transferência] |
| [Stripe — quando ativado] | pagamentos | dados de cobrança | [confirmar] |
| [Provedor de e-mail — quando ativado] | avisos por e-mail | e-mail e conteúdo do aviso | [confirmar] |

[Transferência internacional: descrever a base legal aplicável a cada operador fora do Brasil.]

## 5. Retenção
- **Vídeos excluídos:** ficam disponíveis para restauração por 30 dias e são apagados em seguida.
- **Workspace excluído:** dados apagados na hora; arquivos removidos do armazenamento em até [poucos minutos].
- **Registros de tentativas e auditoria:** [prazo] ⚙️ (hoje não há limpeza automática; definir o prazo e
  implementar, ou declarar o prazo real).
- **Conta excluída:** ver seção 6.

## 6. Seus direitos
Você pode acessar e corrigir seus dados em Configurações, desconectar contas de redes sociais e excluir sua
conta. ⚙️ [Até a correção da Zernio ser implantada, a desconexão no ReelsFlow não revoga a autorização na Zernio;
nesse período, atender pedidos de revogação pelo canal de contato.] [Exportação: "pelo e-mail [contato]" ou "em Configurações" ⚙️ — hoje não há exportação automática.]

**Exclusão da conta:** remove seu perfil, seus vínculos e os workspaces em que você é o único membro (com
vídeos, contas conectadas e agendamentos). Se você for o único proprietário de um workspace com outros
membros, será preciso transferir a propriedade ou excluir esse workspace antes. Conteúdo que você enviou a
workspaces de outras pessoas permanece nesses workspaces. Mantemos um identificador interno (sem nome ou
e-mail) nos registros de auditoria por [prazo], por segurança. ⚙️ [Após a implantação da correção preparada: ao remover uma conta conectada, um workspace ou a sua conta, a
conexão também é desfeita na Zernio. Convites com seu e-mail: definir anonimização (item 8 da auditoria).]

## 7. Segurança
Isolamento dos dados por workspace no banco, armazenamento privado com links temporários, registros de
auditoria e acesso administrativo restrito.

## 8. Integração direta com a Meta (futura)
Hoje o ReelsFlow **não** usa aplicativo próprio na Meta. Se essa integração for ativada, esta política será
atualizada antes, incluindo permissões solicitadas, armazenamento de tokens e o procedimento de exclusão
solicitada pela Meta.

## 9. Alterações
Avisaremos mudanças relevantes por [e-mail/aviso no app] antes de entrarem em vigor.

---

### Diferenças em relação ao texto publicado (`apps/web/app/privacy/page.tsx`)
- Inclui a Zernio e a tabela de operadores; remove "monitoramento de erros" (não há serviço integrado).
- Move permissões, tokens e exclusão via Meta para "integração futura" (hoje inexistentes).
- Corrige "removidos em até 30 dias" para "disponíveis por 30 dias e apagados em seguida".
- Retira a promessa de exportação automática e os prazos de retenção sem rotina correspondente, até decisão.
- Descreve com precisão o efeito da exclusão de conta (bloqueio de proprietário único, conteúdo em workspaces
  de terceiros, auditoria).
