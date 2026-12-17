import { NextResponse } from "next/server";

// 5.2 RC2: integração Apify descontinuada; nenhuma execução existe nem pode ser criada. 410 faz o remetente parar
// de reenviar. Não lê o corpo, não acessa o banco, não chama serviços externos. Ver docs/ZELLON_5_2_APIFY.md.
export async function POST() {
  return NextResponse.json({ ok: false, code: "discontinued" }, { status: 410 });
}
