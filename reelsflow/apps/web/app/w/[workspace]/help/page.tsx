import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireWorkspace } from "@/lib/session";
import { OpenSupport } from "./open-support";

export const metadata: Metadata = { title: "Ajuda" };

type Faq = { q: string; a: React.ReactNode };

/** Central de ajuda: respostas curtas sobre o que o produto faz hoje. Só fatos do sistema; nada de promessa. */
export default async function HelpPage({ params }: { params: Promise<{ workspace: string }> }) {
  const { workspace: slug } = await params;
  await requireWorkspace(slug);
  const w = (p: string) => `/w/${slug}/${p}`;
  const link = (href: string, label: string) => (
    <Link className="underline underline-offset-4" href={href}>
      {label}
    </Link>
  );

  const groups: { title: string; items: Faq[] }[] = [
    {
      title: "Primeiros passos",
      items: [
        { q: "Por onde começo?", a: <>Envie um vídeo em {link(w("upload"), "Enviar")}, edite em {link(w("create"), "Criar")} e agende em {link(w("calendar"), "Calendário")}. O {link(w("overview"), "Resumo")} mostra o que está pendente.</> },
        { q: "Quais vídeos posso enviar?", a: "MP4 ou MOV de até 50 MB por arquivo, de 3 segundos a 15 minutos. Arquivos fora desse padrão são recusados antes do envio." },
        { q: "Como convido alguém da equipe?", a: <>Em {link(w("team"), "Equipe")}, quem é administrador envia o convite por e-mail e escolhe o papel (Leitura, Editor ou Administrador).</> },
      ],
    },
    {
      title: "Legendas e IA",
      items: [
        { q: "A legenda saiu no idioma errado.", a: "No painel Legendas, deixe “Idioma falado” em Detectar automaticamente e escolha o “Idioma das legendas”. Se o vídeo for em outro idioma, a legenda é traduzida mantendo os tempos de cada frase." },
        { q: "Apareceu “limite de uso deste mês”.", a: "A IA e a transcrição têm um teto mensal para controlar custos. Ao atingir o teto, o recurso pausa e volta no início do mês seguinte; o restante do sistema continua funcionando." },
        { q: "A IA publica sozinha?", a: "Não. Sugestões e ações da IA pedem confirmação antes de alterar ou agendar qualquer coisa." },
      ],
    },
    {
      title: "Publicação",
      items: [
        { q: "Como conecto minhas redes?", a: <>Em {link(w("accounts"), "Contas sociais")}. Cada rede pede autorização na própria plataforma; você pode desconectar quando quiser.</> },
        { q: "Uma publicação falhou.", a: <>Veja o motivo em {link(w("queue"), "Fila")} ou em {link(w("notifications"), "Avisos")}. Falhas temporárias são tentadas de novo automaticamente, até um limite de tentativas; depois disso, você decide se reagenda.</> },
      ],
    },
    {
      title: "Plano e pagamento",
      items: [
        { q: "Quanto custa e como pago?", a: <>Plano mensal de R$ 99,90, cobrado pelo Asaas (Pix, boleto ou cartão). Assine em {link(w("billing"), "Plano e faturamento")}.</> },
        { q: "Como cancelo?", a: <>Em {link(w("billing"), "Plano e faturamento")}. O acesso continua até o fim do período já pago e não há nova cobrança.</> },
        { q: "Meu pagamento atrasou.", a: "Há uma carência de 7 dias com o plano ativo. Depois disso, o workspace passa ao plano Starter até o pagamento ser regularizado. Nada é apagado, mas novas criações acima dos limites do Starter ficam bloqueadas." },
      ],
    },
    {
      title: "Conta e privacidade",
      items: [
        { q: "Esqueci minha senha.", a: <>Na tela de entrada, use “Esqueci minha senha” ({link("/forgot-password", "abrir")}). O link chega por e-mail e vale por tempo limitado.</> },
        { q: "Como exporto ou excluo meus dados?", a: <>Em {link("/account", "Minha conta")} você exporta seus dados ou pede a exclusão. Detalhes em {link("/privacy", "Privacidade")} e {link("/terms", "Termos")}.</> },
      ],
    },
  ];

  return (
    <div className="grid max-w-form gap-6">
      <PageHeader title="Ajuda" description="Respostas rápidas para as dúvidas mais comuns. Não encontrou? Fale com o suporte." />
      {groups.map((g) => (
        <Card key={g.title}>
          <CardHeader>
            <CardTitle>{g.title}</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-2">
            {g.items.map((f) => (
              <details key={f.q} className="group rounded-lg border px-4 py-3">
                <summary className="cursor-pointer font-medium">{f.q}</summary>
                <p className="mt-2 text-sm text-muted-foreground">{f.a}</p>
              </details>
            ))}
          </CardContent>
        </Card>
      ))}
      <Card>
        <CardHeader>
          <CardTitle>Ainda precisa de ajuda?</CardTitle>
          <CardDescription>Sua mensagem fica registrada para a equipe, junto com a página de onde foi enviada.</CardDescription>
        </CardHeader>
        <CardContent>
          <OpenSupport />
        </CardContent>
      </Card>
    </div>
  );
}
