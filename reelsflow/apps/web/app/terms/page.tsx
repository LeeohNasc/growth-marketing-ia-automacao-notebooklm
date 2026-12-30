import type { Metadata } from "next";
import { LegalLayout } from "@/components/legal-layout";

export const metadata: Metadata = { title: "Termos de Uso" };

export default function TermsPage() {
  return (
    <LegalLayout title="Termos de Uso" updated="26/12/2026">
      <p>
        <strong>Versão preliminar, sujeita à revisão jurídica.</strong> Fornecedor: <strong>[razão social, CNPJ e endereço a definir]</strong>.
        Atendimento: <strong>[e-mail de atendimento a definir]</strong>.
      </p>
      <h2>1. O serviço</h2>
      <p>
        O Zellon AI é uma plataforma para criar, editar, organizar, agendar e publicar vídeos curtos. Inclui armazenamento dos seus arquivos,
        editor de vídeo, legendas automáticas por transcrição da fala, cortes automáticos, recursos de inteligência artificial para textos e
        sugestões, e publicação automática nas contas que você conectar, por meio das APIs oficiais das plataformas. A disponibilidade de cada
        rede depende das regras e aprovações da própria plataforma, que podem mudar sem aviso. Durante a fase beta, o cadastro é feito por
        convite e os recursos podem mudar.
      </p>
      <h2>2. Sua responsabilidade pelo conteúdo</h2>
      <ul>
        <li>Você declara ter os direitos sobre os vídeos, músicas, imagens e textos que envia, edita ou publica.</li>
        <li>Você é responsável pelo conteúdo publicado e pelo cumprimento dos termos de cada plataforma.</li>
        <li>É proibido usar o serviço para spam, conteúdo ilegal, violação de direitos de terceiros ou para contornar limites das plataformas.</li>
      </ul>
      <h2>3. Publicação automática</h2>
      <p>
        Publicações ocorrem nos horários configurados, sujeitas a limites, indisponibilidades e decisões das plataformas. Quando não for possível
        confirmar se uma publicação ocorreu, ela será marcada para revisão em vez de repetida automaticamente. Não garantimos alcance, engajamento
        ou que um vídeo será classificado em formato específico (ex.: Reels, Shorts).
      </p>
      <h2>4. Inteligência artificial e legendas automáticas</h2>
      <p>
        Textos, sugestões, cortes e legendas gerados automaticamente podem conter erros. Revise antes de publicar. As legendas automáticas
        transcrevem a fala no idioma original do vídeo e, se você escolher outro idioma para as legendas, o texto é traduzido por IA,
        mantendo os tempos; a tradução pode conter imprecisões. Ações sugeridas pela IA só são executadas após a sua confirmação.
      </p>
      <h2>5. Contas conectadas</h2>
      <p>Você pode desconectar contas a qualquer momento. Nunca solicitamos a senha das suas redes sociais.</p>
      <h2>6. Planos, limites e cobrança</h2>
      <ul>
        <li>O plano Starter é gratuito, com limites menores. O plano Pro custa R$ 99,90 por mês, cobrado pela Asaas (Pix, boleto ou cartão de crédito).</li>
        <li>
          A assinatura é renovada automaticamente a cada mês até você cancelar. No cartão, a cobrança é automática; no Pix e no boleto, a fatura é
          enviada a cada ciclo. O plano é liberado após a confirmação do pagamento.
        </li>
        <li>
          Os limites de cada plano (armazenamento, tráfego de arquivos, uso de IA e minutos de transcrição) aparecem na página de planos. Ao atingir
          um limite, o recurso fica indisponível até o próximo ciclo ou até a troca de plano. Não há cobrança automática de excedente.
        </li>
        <li>
          Pagamento em atraso: o plano é mantido por 7 dias; depois, a conta passa ao Starter. Nada é apagado, mas novas criações acima dos limites
          do Starter ficam bloqueadas até a regularização. Em caso de estorno ou contestação do pagamento, a conta passa ao Starter imediatamente.
        </li>
        <li>
          Cancelamento: pode ser feito a qualquer momento na página Assinatura. Não há novas cobranças e o acesso ao Pro continua até o fim do
          período já pago.
        </li>
        <li>
          Direito de arrependimento: em contratação pela internet, você pode desistir em até 7 dias da contratação (art. 49 do Código de Defesa do
          Consumidor). <strong>[Procedimento e prazo de reembolso a definir.]</strong>
        </li>
        <li><strong>[Regra de reajuste de preço e prazo de aviso prévio a definir.]</strong></li>
      </ul>
      <h2>7. Limitação de responsabilidade e foro</h2>
      <p><strong>[A definir com assessoria jurídica.]</strong></p>
    </LegalLayout>
  );
}
