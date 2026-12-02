import type { Metadata } from "next";
import Link from "next/link";
import { MailCheck } from "lucide-react";
import { ResendConfirmationForm } from "./resend-form";

export const metadata: Metadata = { title: "Verifique seu e-mail" };

export default async function CheckEmailPage({ searchParams }: { searchParams: Promise<{ type?: string }> }) {
  const { type } = await searchParams;
  const recovery = type === "recovery";
  return (
    <div className="grid gap-4 text-center">
      <MailCheck className="mx-auto size-10 text-primary" aria-hidden />
      <h1 className="text-2xl font-semibold tracking-tight">Verifique seu e-mail</h1>
      <p className="text-sm text-muted-foreground">
        {recovery
          ? "Se houver uma conta com esse e-mail, enviamos um link para redefinir a senha."
          : "Se o cadastro puder ser concluído, enviamos um link de confirmação. Abra-o para ativar sua conta."}{" "}
        O link expira em pouco tempo; verifique também a caixa de spam.
      </p>
      {recovery ? (
        <p className="text-sm text-muted-foreground">
          Não chegou?{" "}
          <Link href="/forgot-password" className="font-medium underline-offset-4 hover:underline">
            Pedir um novo link
          </Link>
        </p>
      ) : (
        <details className="rounded-lg border p-4 text-left">
          <summary className="cursor-pointer text-sm font-medium">Não recebeu o e-mail?</summary>
          <div className="mt-3">
            <ResendConfirmationForm />
          </div>
        </details>
      )}
      <Link href="/login" className="text-sm font-medium underline-offset-4 hover:underline">
        Voltar para o login
      </Link>
    </div>
  );
}
