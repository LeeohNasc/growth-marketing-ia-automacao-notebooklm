import { NextResponse } from "next/server";

// 5.2 RC2: importação automática do YouTube por provedor externo DESCONTINUADA (decisão do responsável).
// O código original está arquivado na pasta "archive" da raiz (fora do build). Esta rota não faz nenhuma chamada externa:
// responde 410 para qualquer cliente antigo. Ver docs/ZELLON_5_2_APIFY.md.
const gone = () => NextResponse.json({ ok: false, code: "discontinued", available: false }, { status: 410, headers: { "cache-control": "no-store" } });
export const GET = gone;
export const POST = gone;
