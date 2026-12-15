import "server-only";

/**
 * Chave do servidor exigida pelas RPCs de cota (ai_begin/ai_finish/transcribe_begin/transcribe_finish) a partir da
 * migration 44. Sem ela, um usuário autenticado chamaria as RPCs direto pela API REST e reservaria capacidade global,
 * declararia custo inflado ou gastaria o teto de transcrição sem passar pelo servidor (ver docs/RC1_V4_1_SEGURANCA.md).
 * Privilégio mínimo: o banco continua exigindo a sessão do usuário (auth.uid(), papel no workspace, RLS); a chave só
 * prova que o pedido veio do nosso servidor. Não é a service_role e não dá acesso a nenhuma tabela.
 *
 * Transição segura: com AI_SERVER_KEY vazia, as chamadas de IA usam a assinatura antiga (banco sem a migration 44).
 * Depois da migration, sem a chave a IA falha fechada (função não encontrada), nunca aberta.
 */
export function aiServerKey(): string | null {
  const k = process.env.AI_SERVER_KEY?.trim();
  return k && k.length >= 32 && k.length <= 200 ? k : null;
}

/** Argumento extra para as RPCs de cota; vazio quando a chave não está configurada (assinatura anterior). */
export function serverKeyArg(): { p_server_key?: string } {
  const k = aiServerKey();
  return k ? { p_server_key: k } : {};
}
