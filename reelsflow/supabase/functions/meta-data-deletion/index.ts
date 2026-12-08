// Zellon AI · callback de exclusão de dados da Meta como Edge Function (verify_jwt desligado: a Meta não
// envia JWT; a autenticidade vem da assinatura HMAC do signed_request, conferida no handler).
// Segredo necessário (Supabase → Edge Functions → Secrets): META_APP_SECRET. A exclusão roda pela
// conexão do próprio banco (SUPABASE_DB_URL, fornecida pela plataforma) — a chave de serviço não sai do
// Supabase e não precisa estar na Vercel.
import postgres from "npm:postgres@3.4.9";
import { handleDeletionRequest } from "./handler.ts";

let sql: ReturnType<typeof postgres> | null = null;
const db = () => (sql ??= postgres(Deno.env.get("SUPABASE_DB_URL")!, { prepare: false, max: 1 }));

Deno.serve((req) =>
  handleDeletionRequest(req, {
    appSecret: Deno.env.get("META_APP_SECRET") || undefined,
    deleteForUser: async (metaUserId) => {
      const rows = await db()`select public.meta_data_deletion(${metaUserId}) as code`;
      return (rows[0]?.code as string | undefined) ?? null;
    },
    log: (entry) => console.log(JSON.stringify(entry)),
  }),
);
