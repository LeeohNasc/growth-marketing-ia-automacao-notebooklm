import { createRoot } from "react-dom/client";
import { StudioShell } from "../components/studio-shell";
import { ConfirmProvider } from "../components/ui/confirm";
import { EditorialEditor } from "../app/w/[workspace]/create/editorial/[id]/editor";

type Props = Parameters<typeof EditorialEditor>[0];
(window as unknown as { mountEditor: (p: Props) => void }).mountEditor = (p) => {
  const fake = (window as unknown as { __fake: { card: unknown } }).__fake;
  fake.card = { ...p.card };
  createRoot(document.getElementById("root")!).render(
    // Mesmo contexto do app (components/providers.tsx): o editor pede confirmação ao descartar.
    // Mesma moldura da página real (app/w/[workspace]/create/editorial/[id]/page.tsx): o StudioShell de verdade.
    <ConfirmProvider>
      <StudioShell
        backHref={`/w/${p.slug}/create`}
        backLabel="Voltar para Studio"
        tool="Card Editorial"
        description="A prévia é desenhada pelo mesmo código que gera o arquivo final."
      >
        <EditorialEditor {...p} />
      </StudioShell>
    </ConfirmProvider>,
  );
};
document.body.dataset.ready = "1";
