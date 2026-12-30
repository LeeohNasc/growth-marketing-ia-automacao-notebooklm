import { createRoot } from "react-dom/client";
import { ConfirmProvider } from "../components/ui/confirm";
import { EditorialEditor } from "../app/w/[workspace]/create/editorial/[id]/editor";

type Props = Parameters<typeof EditorialEditor>[0];
(window as unknown as { mountEditor: (p: Props) => void }).mountEditor = (p) => {
  const fake = (window as unknown as { __fake: { card: unknown } }).__fake;
  fake.card = { ...p.card };
  // A action real resolve o id da Biblioteca para o storage_path e assina; o stub usa este mapa (stubs.tsx).
  (window as unknown as { __rfLibraryPaths?: Record<string, string> }).__rfLibraryPaths =
    Object.fromEntries((p.libraryVideos ?? []).map((v) => [v.id, v.storage_path]));
  createRoot(document.getElementById("root")!).render(
    // Mesmo contexto do app (components/providers.tsx): o editor pede confirmação ao descartar.
    <ConfirmProvider>
      <EditorialEditor {...p} />
    </ConfirmProvider>,
  );
};
document.body.dataset.ready = "1";
