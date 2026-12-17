import type { Metadata } from "next";
import { headers } from "next/headers";
import { SignInButton } from "@/components/landing/sign-in-button";
import { EscalationKWorkspace } from "@/components/escalation-k/escalation-k-workspace";
import { AppShell } from "@/components/platform/app-shell";
import { Button } from "@/components/platform/button";
import { landingActionContract } from "@/lib/landing-interactions";
import { decideMemberAppDoor } from "@/lib/member-app-door";
import { platformApps } from "@/lib/platform";
import { readAppOpenState } from "@/server/app-registry";
import { getPlatformSessionUser } from "@/server/auth-session";

/**
 * แอปคำนวณค่า K ตามหนังสือ นร 0203/ว 109
 *
 * เป็นเส้นทางของตัวเอง ชนะหน้ารวม /apps/[slug] แบบเดียวกับแอปปรับลดราคา BOQ
 * ต้องเข้าสู่ระบบก่อน ตรวจเซสชันที่ฝั่งเซิร์ฟเวอร์ ไม่ใช่ซ่อนปุ่ม · รอบนี้ยังไม่ตรวจสิทธิ์รายแอป
 * ตารางตัดสินอยู่ที่ `decideMemberAppDoor` (ถามบัญชีก่อน แล้วค่อยดูทะเบียน)
 *
 * หน้าทำงานเก็บงานไว้ในเบราว์เซอร์อย่างเดียว ไม่มีตาราง ไม่ส่งงานขึ้นเซิร์ฟเวอร์
 * และหน้านี้ไม่อ่านค่าใด ๆ จากที่อยู่ของหน้า จึงไม่มีทางเปิดผลของหมวดที่ยังไม่รับรองจากลิงก์
 */

export const metadata: Metadata = {
  title: "ESCALATION K"
};

const SLUG = "escalation-k";

export default async function EscalationKPage() {
  const app = platformApps.find((entry) => entry.slug === SLUG);
  if (!app) throw new Error("platformApps ไม่มีรายการ escalation-k แล้ว — หน้านี้พึ่งรายการนั้น");

  const user = await getPlatformSessionUser(await headers());
  const signedIn = user !== null;
  const door = decideMemberAppDoor(signedIn ? await readAppOpenState(SLUG) : "unknown", signedIn);

  if (door === "sign_in") {
    return (
      <AppShell app={app}>
        <section className="app-workspace-intro">
          <div className="container">
            <div className="eyebrow">{app.eyebrow}</div>
            <h1>{app.name}</h1>
            <p>{app.description}</p>
            <p className="hero__note">ต้องเข้าสู่ระบบด้วยบัญชีนายช่างหมูก่อน จึงจะเปิดหน้าทำงานของ {app.name} ได้</p>
            <div className="hero__actions">
              <SignInButton />
              <Button tone="primary" href={landingActionContract.allAppsHref}>{landingActionContract.allAppsLabel}</Button>
            </div>
          </div>
        </section>
      </AppShell>
    );
  }

  if (door === "preparing") {
    return (
      <AppShell app={app}>
        <section className="app-workspace-intro">
          <div className="container">
            <div className="eyebrow">{app.eyebrow}</div>
            <h1>{app.name}</h1>
            <p className="hero__note">
              {app.name} ประกาศไว้แล้วแต่ยังกำลังเตรียมระบบอยู่ จึงยังเปิดหน้าทำงานไม่ได้
              เมื่อผู้ดูแลเปิดใช้งาน หน้านี้จะเปิดให้ทันทีโดยไม่ต้องสมัครอะไรเพิ่ม
            </p>
            <div className="hero__actions">
              <Button tone="primary" href={landingActionContract.allAppsHref}>{landingActionContract.allAppsLabel}</Button>
            </div>
          </div>
        </section>
      </AppShell>
    );
  }

  return (
    <AppShell app={app}>
      <EscalationKWorkspace />
    </AppShell>
  );
}
