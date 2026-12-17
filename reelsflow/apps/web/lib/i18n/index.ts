import { DEFAULT_LOCALE, type Locale } from "./config";
import en from "./messages/en";
import es from "./messages/es";
import ptBR, { type Messages } from "./messages/pt-BR";

export type { Messages };
export * from "./config";

const DICTS: Record<Locale, Messages> = { "pt-BR": ptBR, en, es };

/** Textos do idioma pedido (padrão: português). Os três dicionários são pequenos e ficam no mesmo pacote. */
export function messagesFor(locale: Locale | undefined | null): Messages {
  return DICTS[locale ?? DEFAULT_LOCALE] ?? ptBR;
}

/** Traduz os erros de campo do pacote de domínio (escritos em português) mantendo o texto original como reserva. */
export function translateFieldErrors(errors: Record<string, string>, t: Messages): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(errors)) out[k] = t.validation[v] ?? v;
  return out;
}

/** Mensagem do Supabase Auth no idioma da interface, sem revelar se um e-mail existe. */
export function authError(t: Messages, code: string | undefined): string {
  switch (code) {
    case "invalid_credentials":
    case "email_not_confirmed":
    case "weak_password":
    case "same_password":
    case "signup_disabled":
      return t.auth.errors[code];
    case "over_request_rate_limit":
    case "over_email_send_rate_limit":
      return t.auth.errors.rate_limit;
    default:
      return t.auth.errors.generic;
  }
}
