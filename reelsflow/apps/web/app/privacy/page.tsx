import type { Metadata } from "next";
import { LegalLayout } from "@/components/legal-layout";

export const metadata: Metadata = { title: "Política de Privacidade" };

export default function PrivacyPage() {
  return (
    <LegalLayout title="Política de Privacidade" updated="26/12/2026">
      <p>
        <strong>Versão preliminar, sujeita à revisão jurídica.</strong>
      </p>
      <p>
        Esta política descreve como o Zellon AI (“nós”) trata dados pessoais ao oferecer o serviço de criação, edição, organização, agendamento
        e publicação de vídeos em redes sociais, nos termos da Lei nº 13.709/2018 (LGPD). Controlador: <strong>[razão social, CNPJ e endereço a definir]</strong>.
        Encarregado (DPO): <strong>[nome e e-mail a definir]</strong>.
      </p>
      <h2>1. Dados que tratamos</h2>
      <ul>
        <li>Cadastro: nome, e-mail, senha (armazenada apenas como hash pelo provedor de autenticação), fuso horário.</li>
        <li>Conteúdo enviado por você: vídeos, legendas, hashtags e metadados técnicos extraídos dos arquivos (duração, resolução, codecs).</li>
        <li>
          Contas conectadas da Meta (Facebook e Instagram): identificadores das Páginas e contas profissionais, nome de exibição, foto de perfil,
          identificador do usuário no app e tokens de acesso. Tokens são armazenados criptografados (AES-256-GCM) e usados somente para
          publicar o conteúdo que você agendou e consultar o status dessas publicações.
        </li>
        <li>
          Contas conectadas por meio da Zernio (TikTok e YouTube, quando disponível): identificadores da conta e as autorizações necessárias
          para publicar o conteúdo que você agendou.
        </li>
        <li>
          Pagamento do plano Pro: nome, CPF ou CNPJ e e-mail são enviados à Asaas para emitir as cobranças. O CPF/CNPJ não fica guardado no
          Zellon AI. Os dados do cartão são digitados na página da Asaas e não passam pelo Zellon AI. Guardamos o histórico das cobranças
          (situação, valores, vencimento, data de pagamento e link da fatura) e o identificador de cliente na Asaas.
        </li>
        <li>Transcrições: o texto das falas dos vídeos que você mandou legendar ou cortar automaticamente.</li>
        <li>Registros operacionais: histórico de publicações, tentativas, erros e auditoria de ações no workspace.</li>
      </ul>
      <h2>2. Permissões solicitadas à Meta e finalidade</h2>
      <ul>
        <li>pages_show_list, pages_read_engagement: listar as Páginas que você administra e ler informações necessárias à publicação.</li>
        <li>pages_manage_posts: publicar Reels nas Páginas que você escolher.</li>
        <li>instagram_basic, instagram_content_publish: identificar a conta profissional vinculada e publicar Reels nela.</li>
      </ul>
      <p>Não vendemos dados, não usamos dados das redes para publicidade e não acessamos mensagens privadas.</p>
      <h2>3. Bases legais</h2>
      <p>Execução de contrato (prestação do serviço e cobrança), cumprimento de obrigação legal (registros fiscais de pagamento), consentimento (conexão das contas, revogável a qualquer momento) e legítimo interesse (segurança e prevenção a fraudes).</p>
      <h2>4. Compartilhamento</h2>
      <p>
        Com operadores necessários ao serviço. Em uso: Supabase (banco de dados, autenticação e armazenamento de arquivos), Vercel (hospedagem
        da aplicação e registros técnicos), Groq (inteligência artificial e transcrição), Asaas (cobrança), Meta (publicação no Facebook e no
        Instagram) e Zernio (publicação no TikTok e no YouTube, quando você conecta essas contas). Previstos: Resend (envio de e-mails do
        sistema) e Cloudflare (armazenamento de arquivos). Alguns desses operadores tratam dados fora do Brasil.{" "}
        <strong>[Países, mecanismo de transferência internacional e contratos com os operadores a validar juridicamente.]</strong>
      </p>
      <h3>Pagamentos (Asaas)</h3>
      <p>
        A Asaas recebe nome, CPF ou CNPJ e e-mail para criar o cliente e as cobranças, e processa Pix, boleto e cartão na página dela. O Zellon AI
        recebe da Asaas apenas a situação e os valores das cobranças para liberar ou suspender o plano. O tratamento feito pela Asaas também
        segue a política de privacidade dela.
      </p>
      <h3>Inteligência artificial (Groq)</h3>
      <p>
        Quando você usa os recursos de IA (geração de legendas, calendário editorial e o Zellon Assistant), o texto que você escreve, um contexto
        mínimo do workspace e, no assistente, os resultados das consultas necessárias à sua pergunta (por exemplo, nomes de contas, estados de
        publicações e números agregados) são enviados à Groq, Inc. para gerar a resposta. Não enviamos seu e-mail, senhas, tokens das redes nem
        arquivos de vídeo para esses recursos de texto; a pessoa é identificada junto à Groq apenas por um código pseudônimo (hash), sem nome nem e-mail. O Zellon AI não guarda o texto dos
        pedidos nem das respostas no servidor: registramos somente uso (tokens, custo, tempo e erros). Quando o assistente propõe uma ação,
        guardamos a proposta (por exemplo, as legendas ou horários sugeridos) por até 30 dias, para executar exatamente o que você confirmou. O histórico da conversa com o assistente fica apenas no seu
        navegador por até 7 dias e pode ser apagado a qualquer momento. Ações sugeridas pela IA só são executadas após a sua confirmação.
      </p>
      <p>
        <strong>Legendas automáticas e cortes automáticos (transcrição):</strong> quando você pede legendas automáticas ou cortes automáticos, o
        áudio do vídeo (o arquivo enviado ou somente o áudio extraído dele) é enviado à Groq para transcrever a fala. O texto transcrito fica
        guardado no Zellon AI junto ao vídeo, para não transcrever de novo, e é apagado quando o vídeo é excluído definitivamente. Nos cortes
        automáticos, o texto transcrito também é enviado à Groq para sugerir os melhores trechos e, quando você escolhe legendas em outro
        idioma, para traduzi-lo. O texto traduzido fica apenas no seu projeto.{" "}
        <strong>[A validar juridicamente: transferência internacional, base legal e prazo de retenção de dados pela Groq.]</strong>
      </p>
      <h2>5. Retenção</h2>
      <ul>
        <li>Vídeos excluídos: removidos definitivamente em até 30 dias.</li>
        <li>Transcrições: apagadas com o vídeo correspondente.</li>
        <li>Histórico de cobranças: mantido pelo prazo exigido pela legislação fiscal, mesmo após o cancelamento. <strong>[Prazo a definir com a assessoria.]</strong></li>
        <li>Tokens de acesso: apagados ao desconectar a conta, excluir o workspace ou a conta, ou mediante solicitação de exclusão pela Meta.</li>
        <li>Registros de tentativas: 180 dias; auditoria: 1 ano; registros de uso da IA (sem conteúdo): 180 dias; propostas de ação do assistente: 30 dias. <strong>[Prazos a validar juridicamente.]</strong></li>
      </ul>
      <h2>6. Seus direitos</h2>
      <p>
        Você pode acessar, corrigir, exportar e excluir seus dados, revogar consentimentos e desconectar contas a qualquer momento em
        Configurações. A exclusão da conta remove seus dados pessoais e os workspaces em que você é o único membro.
      </p>
      <h2>7. Exclusão de dados solicitada pela Meta</h2>
      <p>
        Se você remover o nosso aplicativo das configurações do Facebook, recebemos uma solicitação de exclusão e apagamos as credenciais e os dados das
        contas vinculadas. Você recebe um código para acompanhar o status em <code>/data-deletion/&lt;código&gt;</code>.
      </p>
      <h2>8. Cookies e armazenamento no navegador</h2>
      <p>
        Usamos apenas cookies necessários: os que mantêm você conectado e o que guarda o idioma escolhido. O navegador também guarda preferências, o histórico do assistente (até 7
        dias) e referências a arquivos já processados. Não usamos cookies de publicidade nem ferramentas de rastreamento de terceiros.
      </p>
      <h2>9. Segurança</h2>
      <p>Isolamento de dados por workspace no banco, criptografia de tokens, armazenamento privado com links temporários e registros de auditoria.</p>
      <h2>10. Contato</h2>
      <p><strong>[E-mail de contato e do encarregado a definir.]</strong></p>
    </LegalLayout>
  );
}
