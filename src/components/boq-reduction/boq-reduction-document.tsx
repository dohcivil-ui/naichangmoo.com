import { formatBaht } from "@/lib/thai-baht";
import { formatQuantityMilli, type ReductionResult } from "@/lib/w651-reduction";

/**
 * เอกสารแนบท้ายสัญญาตามสิ่งที่ส่งมาด้วย 2 ของหนังสือ ว 651 — แบบแสดงรายการ ปริมาณงาน และราคา
 * ที่ปรับลดแล้ว
 *
 * เป็นรายงานไหลต่อเนื่องแบบ Backup Sheet ให้เบราว์เซอร์แบ่งหน้าเอง หัวตารางซ้ำทุกหน้าด้วย
 * `thead` · กระดาษมีแต่ราคาที่ปรับลดกับราคาต่อหน่วย ไม่มีคอลัมน์ราคากลาง ไม่มีเครื่องหมาย (*)
 * และไม่มีข้อความเตือนของแอป เพราะเป็นเอกสารที่ไปอยู่ในสัญญา ราคากลางรายแถวอยู่บนจอและในไฟล์ Excel
 *
 * ช่องข้อมูลโครงการที่ผู้ใช้ไม่ได้กรอก พิมพ์เป็นเส้นว่างให้เขียนมือ
 */

export type DocumentProject = { name: string; agency: string; contractor: string; budgetSatang: bigint | null };

function Field({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="boq-sheet__field">
      <dt>{label}</dt>
      <dd>{value ? value : <span className="boq-sheet__blank" aria-label="เว้นว่างไว้ให้เขียน" />}</dd>
    </div>
  );
}

export function BoqReductionDocument({ result, project }: { result: ReductionResult; project: DocumentProject }) {
  return (
    <section className="boq-sheet">
      <header className="boq-sheet__head">
        <h2>แบบแสดงรายการ ปริมาณงาน และราคา</h2>
        <p>เอกสารแนบท้ายสัญญาจ้างก่อสร้าง</p>
      </header>

      <dl className="boq-sheet__fields">
        <Field label="โครงการ" value={project.name.trim() || null} />
        <Field label="หน่วยงานเจ้าของโครงการ" value={project.agency.trim() || null} />
        <Field label="วงเงินงบประมาณ" value={project.budgetSatang === null ? null : `${formatBaht(project.budgetSatang)} บาท`} />
        <Field label="ราคากลางงานก่อสร้าง" value={`${formatBaht(result.centralTotalSatang)} บาท`} />
        <Field label="วงเงินตามสัญญา" value={`${formatBaht(result.bidSatang)} บาท`} />
        <Field label="ชื่อผู้รับจ้าง" value={project.contractor.trim() || null} />
      </dl>

      <table className="boq-sheet__table">
        <colgroup>
          <col style={{ width: "13mm" }} />
          <col style={{ width: "67mm" }} />
          <col style={{ width: "14mm" }} />
          <col style={{ width: "20mm" }} />
          <col style={{ width: "30mm" }} />
          <col style={{ width: "26mm" }} />
        </colgroup>
        <thead>
          <tr>
            <th rowSpan={2}>ลำดับที่</th>
            <th rowSpan={2}>รายการ</th>
            <th rowSpan={2}>หน่วย</th>
            <th rowSpan={2}>จำนวน</th>
            <th colSpan={2}>ราคาที่ปรับลดตามคำเสนอ (บาท)</th>
          </tr>
          <tr>
            <th>ราคา</th>
            <th>ราคาต่อหน่วย</th>
          </tr>
        </thead>
        <tbody>
          {result.lines.map((line) => {
            if (line.kind === "item") {
              return (
                <tr key={line.id}>
                  <td>{line.no}</td>
                  <td>{line.title}</td>
                  <td>{line.unit}</td>
                  <td className="boq-sheet__num">{formatQuantityMilli(line.quantityMilli)}</td>
                  <td className="boq-sheet__num">{formatBaht(line.reducedSatang)}</td>
                  <td className="boq-sheet__num">{formatBaht(line.unitPriceSatang)}</td>
                </tr>
              );
            }
            if (line.kind === "subtotal") {
              return (
                <tr key={`subtotal-${line.ofId}`} className="boq-sheet__subtotal">
                  <td />
                  <td colSpan={3}>รวม{line.title}</td>
                  <td className="boq-sheet__num">{formatBaht(line.reducedSatang)}</td>
                  <td />
                </tr>
              );
            }
            return (
              <tr key={line.id} className={line.kind === "heading" ? undefined : "boq-sheet__group"}>
                <td>{line.no}</td>
                <td colSpan={5}>{line.title}</td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr className="boq-sheet__subtotal">
            <td />
            <td colSpan={3}>วงเงินตามสัญญา</td>
            <td className="boq-sheet__num">{formatBaht(result.reducedTotalSatang)}</td>
            <td />
          </tr>
        </tfoot>
      </table>
    </section>
  );
}
