import type { Metadata } from "next";
import { AppShell } from "@/components/platform/app-shell";
import { Button } from "@/components/platform/button";
import { BoqReductionWorkspace, type BoqReductionExample } from "@/components/boq-reduction/boq-reduction-workspace";
import { landingActionContract } from "@/lib/landing-interactions";
import { platformApps } from "@/lib/platform";
import { decidePublicAppDoor } from "@/lib/public-app-door";
import type { DraftRow } from "@/lib/w651-input";
import { w651Examples } from "@/lib/w651-reduction";
import { readAppOpenState } from "@/server/app-registry";

/**
 * แอปปรับลดราคา BOQ ตามหนังสือ ว 651
 *
 * เป็นเส้นทางของตัวเอง ไม่ผ่าน /apps/[slug] เพราะประตูนั้นถามหาบัญชีก่อนเสมอ ส่วนแอปนี้
 * เจ้าของงานตัดสินให้เปิดโดยไม่ต้องเข้าสู่ระบบ และเก็บงานไว้ในเบราว์เซอร์อย่างเดียว
 * หน้านี้จึงไม่อ่านเซสชัน ไม่มีตาราง และไม่มีการส่งงานขึ้นเซิร์ฟเวอร์
 *
 * ทะเบียนยังมีเสียงอยู่หนึ่งเรื่อง คือ "ประกาศแล้วแต่ยังเตรียมระบบ" ซึ่งปิดหน้าทำงาน
 * (ADR 0014 ข้อ 4 · ตารางตัดสินอยู่ที่ `decidePublicAppDoor`)
 */

export const metadata: Metadata = {
  title: "ปรับลดราคา BOQ (ว 651)"
};

const SLUG = "boq-reduction";

type ExampleRow = { id: string; kind: DraftRow["kind"]; no: string; title: string } & Partial<
  Pick<DraftRow, "unit" | "quantity" | "cost" | "factor" | "special">
>;

/** ตัวอย่างที่ 1 ของสิ่งที่ส่งมาด้วย 1 ชุดเดียวกับ golden test — ราคากลางเว้นว่างให้คิดจากค่างานต้นทุน × Factor */
function exampleOne(): BoqReductionExample {
  const example = w651Examples[0];
  if (!example) throw new Error("ชุดข้อมูล ว 651 ไม่มีตัวอย่างที่ 1 แล้ว — ปุ่มตัวอย่างพึ่งชุดนั้น");
  const rows: DraftRow[] = (example.rows as ExampleRow[]).map((row) => ({
    id: row.id,
    kind: row.kind,
    no: row.no,
    title: row.title,
    unit: row.unit ?? "",
    quantity: row.quantity ?? "",
    cost: row.cost ?? "",
    factor: row.factor ?? "",
    central: "",
    special: row.special ?? false
  }));
  return { rows, bid: example.bid };
}

export default async function BoqReductionPage({ searchParams }: { searchParams: Promise<{ example?: string | string[] }> }) {
  const app = platformApps.find((entry) => entry.slug === SLUG);
  if (!app) throw new Error("platformApps ไม่มีรายการ boq-reduction แล้ว — หน้านี้พึ่งรายการนั้น");

  if (decidePublicAppDoor(await readAppOpenState(SLUG)) === "preparing") {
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

  const { example } = await searchParams;
  const wantsExample = example === "1";

  return (
    <AppShell app={app}>
      <BoqReductionWorkspace example={wantsExample ? exampleOne() : null} sampleOne={exampleOne()} />
    </AppShell>
  );
}
