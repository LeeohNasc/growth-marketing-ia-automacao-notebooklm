import type { Metadata } from "next";
import Link from "next/link";
import { MailCheck } from "lucide-react";
import { getT } from "@/lib/i18n/server";
import { ResendConfirmationForm } from "./resend-form";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT()).t.auth.checkTitle };
}

export default async function CheckEmailPage({ searchParams }: { searchParams: Promise<{ type?: string }> }) {
  const { type } = await searchParams;
  const recovery = type === "recovery";
  const { t } = await getT();
  return (
    <div className="grid gap-4 text-center">
      <MailCheck className="mx-auto size-10 text-primary" aria-hidden />
      <h1 className="text-page-title">{t.auth.checkTitle}</h1>
      <p className="text-sm text-muted-foreground">
        {recovery ? t.auth.checkRecovery : t.auth.checkSignup} {t.auth.checkExpires}
      </p>
      {recovery ? (
        <p className="text-sm text-muted-foreground">
          {t.auth.notArrived}{" "}
          <Link href="/forgot-password" className="font-medium underline-offset-4 hover:underline">
            {t.auth.requestNewLink}
          </Link>
        </p>
      ) : (
        <details className="rounded-lg border p-4 text-left">
          <summary className="cursor-pointer text-sm font-medium">{t.auth.notReceived}</summary>
          <div className="mt-3">
            <ResendConfirmationForm />
          </div>
        </details>
      )}
      <Link href="/login" className="text-sm font-medium underline-offset-4 hover:underline">
        {t.auth.backToLogin}
      </Link>
    </div>
  );
}
