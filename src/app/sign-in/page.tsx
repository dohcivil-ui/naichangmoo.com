import { headers } from "next/headers";
import { PlatformFooter } from "@/components/platform/platform-footer";
import { SiteHeader } from "@/components/platform/site-header";
import { SignInOptions } from "@/components/platform/sign-in-options";
import { Button } from "@/components/platform/button";
import { getPlatformSessionUser } from "@/server/auth-session";
import { configuredSignInProviders, safeCallbackPath, signInProviderLabel } from "@/server/sign-in-providers";
import { DEFAULT_LOGIN_CALLBACK, getLoginInteractionContract, landingActionContract } from "@/lib/landing-interactions";

export const metadata = {
  title: "เข้าสู่ระบบ | นายช่างหมู",
  robots: { index: false, follow: false }
};

/**
 * หน้าเดียวของการเข้าสู่ระบบและสมัครสมาชิก — ปุ่มเข้าสู่ระบบทุกปุ่มของเว็บพามาที่นี่
 *
 * ช่องทางที่แสดงอ่านจากค่าในเซิร์ฟเวอร์ตอนเปิดหน้า (`configuredSignInProviders`) จึงแสดง
 * **เฉพาะช่องทางที่ตั้งค่าแล้ว** ช่องทางที่ยังไม่มีค่าจะไม่มีปุ่มให้กดแล้วพัง ·
 * `callbackURL` มาจากลิงก์ซึ่งใครก็แต่งได้ จึงรับเฉพาะ path ในเว็บเราเอง (`safeCallbackPath`)
 */
export default async function SignInPage({ searchParams }: { searchParams: Promise<{ callbackURL?: string | string[] }> }) {
  const params = await searchParams;
  const raw = Array.isArray(params.callbackURL) ? params.callbackURL[0] : params.callbackURL;
  const callbackURL = safeCallbackPath(raw, DEFAULT_LOGIN_CALLBACK);
  const authEnabled = process.env.NEXT_PUBLIC_AUTH_ENABLED === "true";
  const user = authEnabled ? await getPlatformSessionUser(await headers()) : null;
  const options = configuredSignInProviders().map((id) => ({ id, label: signInProviderLabel[id] }));

  return (
    <main className="site-shell">
      <SiteHeader />
      <div className="container account-page sign-in-page">
        <section className="account-page__card">
          <h1>เข้าสู่ระบบ</h1>
          {!authEnabled ? (
            <p>{getLoginInteractionContract(false).notice}</p>
          ) : user ? (
            <>
              <p>เข้าสู่ระบบอยู่แล้วในชื่อ {user.name.trim() || user.email}</p>
              <Button tone="primary" href={callbackURL}>ไปต่อ</Button>
            </>
          ) : options.length === 0 ? (
            <p>ยังไม่เปิดให้เข้าสู่ระบบในตอนนี้ ติดต่อเราทาง LINE ได้ตลอด</p>
          ) : (
            <>
              <p>ครั้งแรกระบบจะสร้างบัญชีให้อัตโนมัติ ไม่ต้องสมัครแยก</p>
              <SignInOptions options={options} callbackURL={callbackURL} />
            </>
          )}
          <Button tone="quiet" href={landingActionContract.homeHref}>{landingActionContract.homeLabel}</Button>
        </section>
      </div>
      <PlatformFooter />
    </main>
  );
}
