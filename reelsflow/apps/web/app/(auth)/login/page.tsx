import type { Metadata } from "next";
import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { getT } from "@/lib/i18n/server";
import { LoginForm } from "./login-form";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT()).t.auth.signInTitle };
}

const NOTICE_VARIANT = {
  "password-updated": "success",
  "account-deleted": "success",
  "link-invalid": "destructive",
  "session-ended": "destructive",
} as const;
type NoticeKey = keyof typeof NOTICE_VARIANT;
const isNotice = (v: string | undefined): v is NoticeKey => !!v && Object.hasOwn(NOTICE_VARIANT, v);

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; notice?: string }> }) {
  const { next, notice } = await searchParams;
  const { t } = await getT();
  const n = isNotice(notice) ? { text: t.auth.notices[notice], variant: NOTICE_VARIANT[notice] } : undefined;
  return (
    <div className="grid gap-6">
      <div className="grid gap-1">
        <h1 className="text-page-title">{t.auth.signInTitle}</h1>
        <p className="text-sm text-muted-foreground">{t.auth.signInSubtitle}</p>
      </div>
      {n && <Alert variant={n.variant}>{n.text}</Alert>}
      <LoginForm next={next} />
      <p className="text-center text-sm text-muted-foreground">
        {t.auth.noAccount}{" "}
        <Link href="/signup" className="font-medium text-foreground underline-offset-4 hover:underline">
          {t.common.signUp}
        </Link>
      </p>
    </div>
  );
}
