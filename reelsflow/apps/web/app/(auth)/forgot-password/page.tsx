import type { Metadata } from "next";
import Link from "next/link";
import { getT } from "@/lib/i18n/server";
import { ForgotForm } from "./forgot-form";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT()).t.auth.forgotTitle };
}

export default async function ForgotPasswordPage() {
  const { t } = await getT();
  return (
    <div className="grid gap-6">
      <div className="grid gap-1">
        <h1 className="text-page-title">{t.auth.forgotTitle}</h1>
        <p className="text-sm text-muted-foreground">{t.auth.forgotSubtitle}</p>
      </div>
      <ForgotForm />
      <Link href="/login" className="text-center text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
        {t.auth.backToLogin}
      </Link>
    </div>
  );
}
