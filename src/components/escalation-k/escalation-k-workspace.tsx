"use client";

import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { Button } from "@/components/platform/button";
import { ThaiDateField } from "@/components/ui/thai-date-field";
import {
  blankDraft,
  blankPeriod,
  formatMonthKey,
  isoToBuddhistDate,
  joinMonthKey,
  MAX_PERIODS,
  MAX_BUDDHIST_YEAR,
  MIN_BUDDHIST_YEAR,
  parseIndexValue,
  splitMonthKey,
  type ContractDraft,
  type EscalationDraft,
  type IndexRejection,
  type PeriodDraft
} from "@/lib/escalation-k-input";
import {
  deliveredBeforeSigning,
  evaluatePeriod,
  formulaLock,
  formulaText,
  groupLocks,
  missingStep,
  periodAmountSummary,
  periodThreshold,
  requiredMonths,
  requiredVariables,
  resolveContractRules,
  screenFormulas,
  screenGroups,
  screenIndexSource,
  screenMethod,
  screenRulebookNotes,
  screenSourceDocument,
  screenVariables,
  thresholdPercent,
  type FormulaLock,
  type MissingItem,
  type PeriodOutcome
} from "@/lib/escalation-k-screen";
import {
  clearEscalationDraft,
  getEscalationRaw,
  getEscalationSaveFailed,
  getEscalationServerRaw,
  parseEscalationDraft,
  saveEscalationDraft,
  serialiseEscalationDraft,
  subscribeEscalationStore
} from "@/lib/escalation-k-storage";
import { formatBaht, parseBaht } from "@/lib/thai-baht";
import { THAI_MONTH_FULL } from "@/lib/thai-date";

/**
 * หน้าทำงานของแอปค่า K — เจ็ดขั้น แสดงทีละขั้น
 *
 * ไฟล์นี้ไม่มีตรรกะคำนวณ ทุกคำตัดสิน (หลักเกณฑ์ที่ใช้ ตัวล็อกการรับรอง ผลของงวด) มาจาก
 * `escalation-k-screen.ts` ซึ่งเป็นประตูเดียวสู่แกนคำนวณ · ส่วนแสดงตัวเลขผลลัพธ์ยังไม่เปิดในรอบนี้
 * ถึงชั้นตรรกะจะตอบว่าคำนวณได้ หน้าจอก็แสดงเพียงข้อความว่าส่วนแสดงผลยังไม่เปิดใช้
 *
 * งานเก็บในเบราว์เซอร์ของเครื่องนี้อย่างเดียว เก็บเฉพาะที่ผู้ใช้กรอก ขั้นที่เปิดอยู่ไม่เก็บ
 */

type Step = 1 | 2 | 3 | 4 | 5 | 6 | 7;

const STEPS: { id: Step; label: string }[] = [
  { id: 1, label: "ข้อมูลสัญญา" },
  { id: 2, label: "เลือกสูตร K" },
  { id: 3, label: "งวดงาน" },
  { id: 4, label: "ดัชนีราคา" },
  { id: 5, label: "ค่า K" },
  { id: 6, label: "เงินชดเชย" },
  { id: 7, label: "ใบรายการคำนวณ" }
];

const RESULT_STEP_TEXT: Record<5 | 6 | 7, { title: string; whenCertified: string }> = {
  5: {
    title: "ค่า K ของงวด",
    whenCertified: "เมื่อหมวดของสูตรนี้มีผู้รับรองแล้ว ขั้นนี้จะแสดงค่า K ของงวดที่เลือกทีละพจน์"
  },
  6: {
    title: "เงินชดเชยของงวด",
    whenCertified:
      "เมื่อหมวดของสูตรนี้มีผู้รับรองแล้ว และหลักเกณฑ์ส่วนต่างของงวดได้รับการยืนยันกับเอกสารต้นฉบับ ขั้นนี้จะแสดงเงินชดเชยของงวดที่เลือก"
  },
  7: {
    title: "ใบรายการคำนวณ",
    whenCertified: "เมื่อหมวดของสูตรนี้มีผู้รับรองแล้ว ขั้นนี้จะออกใบรายการคำนวณของงวดที่เลือก"
  }
};

const LOCK_EXPLANATION =
  "สูตรในแอปนี้ถอดจากภาพสแกนของหนังสือ นร 0203/ว 109 ตัวเลขที่ออกจากสูตรซึ่งยังไม่มีวิศวกรตรวจเทียบต้นฉบับ จะดูเหมือนตัวเลขที่ตรวจแล้วเมื่อไปอยู่ในเอกสารแนบสัญญา ระบบจึงไม่แสดงค่า K และเงินชดเชยจนกว่าหมวดนี้จะมีผู้รับรอง ข้อมูลที่กรอกไว้ยังอยู่ครบ";

const UNVERIFIED_RULE = "หลักเกณฑ์ข้อนี้ยังไม่ได้ยืนยันกับเอกสารต้นฉบับ";

const INDEX_ISSUE: Record<Exclude<IndexRejection, "empty">, string> = {
  not_a_number: "ต้องเป็นตัวเลข",
  not_positive: "ต้องมากกว่าศูนย์",
  too_many_decimals: "ทศนิยมไม่เกิน 3 ตำแหน่ง",
  too_large: "ตัวเลขใหญ่เกินกว่าที่รับได้"
};

const newId = () => crypto.randomUUID();

const isBlank = (draft: EscalationDraft) => serialiseEscalationDraft(draft) === serialiseEscalationDraft(blankDraft());

/**
 * ชั้นนอกอ่านงานที่ค้างอยู่ในเบราว์เซอร์ แล้วส่งให้ชั้นในเป็นค่าตั้งต้น — แบบแผนเดียวกับ
 * หน้าทำงานปรับลดราคา BOQ · รอบแรกวาดด้วยสแนปช็อตฝั่งเซิร์ฟเวอร์ (ว่าง) แล้วสลับเป็นของจริง
 * ส่วน `key` ทำให้ชั้นในเกิดใหม่พร้อมค่าตั้งต้นชุดใหม่เมื่อของจริงมาถึง
 */
export function EscalationKWorkspace() {
  const raw = useSyncExternalStore(subscribeEscalationStore, getEscalationRaw, getEscalationServerRaw);
  const restored = useMemo(() => parseEscalationDraft(raw === "" ? null : raw), [raw]);
  return <EscalationKBoard key={restored ? "restored" : "fresh"} restored={restored} />;
}

function EscalationKBoard({ restored }: { restored: EscalationDraft | null }) {
  const [draft, setDraft] = useState<EscalationDraft>(() => restored ?? blankDraft());
  const [step, setStep] = useState<Step>(1);
  const [groupId, setGroupId] = useState<string>(
    () => screenFormulas.find((formula) => formula.id === restored?.formulaId)?.groupId ?? screenGroups[0]?.id ?? ""
  );
  const [selectedPeriodId, setSelectedPeriodId] = useState<string>(() => restored?.periods[0]?.id ?? "");
  const saveFailed = useSyncExternalStore(subscribeEscalationStore, getEscalationSaveFailed, () => false);

  useEffect(() => {
    // กระดานเปล่าห้ามเขียนทับงานที่ค้างอยู่ — กันทั้งโหมดตรวจสอบของ React และแท็บที่สองที่ยังว่าง
    if (isBlank(draft) && getEscalationRaw() !== "") return;
    saveEscalationDraft(draft);
  }, [draft]);

  const setContract = (patch: Partial<ContractDraft>) => setDraft((current) => ({ ...current, contract: { ...current.contract, ...patch } }));

  const updatePeriod = (id: string, patch: Partial<PeriodDraft>) =>
    setDraft((current) => ({ ...current, periods: current.periods.map((period) => (period.id === id ? { ...period, ...patch } : period)) }));

  const addPeriod = () => {
    if (draft.periods.length >= MAX_PERIODS) return;
    const id = newId();
    setDraft((current) => ({ ...current, periods: [...current.periods, { ...blankPeriod(id), no: String(current.periods.length + 1) }] }));
    if (selectedPeriodId === "") setSelectedPeriodId(id);
  };

  const removePeriod = (id: string) => {
    setDraft((current) => ({ ...current, periods: current.periods.filter((period) => period.id !== id) }));
    if (selectedPeriodId === id) setSelectedPeriodId(draft.periods.find((period) => period.id !== id)?.id ?? "");
  };

  const setIndex = (month: string, variable: string, value: string) =>
    setDraft((current) => ({ ...current, indices: { ...current.indices, [month]: { ...current.indices[month], [variable]: value } } }));

  const clearAll = () => {
    if (!window.confirm("ล้างงานนี้ทั้งหมด? ข้อมูลที่กรอกไว้ในเบราว์เซอร์เครื่องนี้จะถูกลบ")) return;
    clearEscalationDraft();
    setDraft(blankDraft());
    setSelectedPeriodId("");
    setGroupId(screenGroups[0]?.id ?? "");
    setStep(1);
  };

  const effectivePeriodId = draft.periods.some((period) => period.id === selectedPeriodId) ? selectedPeriodId : (draft.periods[0]?.id ?? "");

  return (
    <section className="escalation-k">
      <div className="container">
        <div className="escalation-k__screen">
          <div className="workspace-panel">
            <div className="workspace-callout">
              <div>
                <strong>คำนวณตามหนังสือ {screenSourceDocument} ทุกหมวดต้องมีผู้รับรองการถอดสูตรก่อนจึงจะได้ค่า K</strong>
                <p>
                  งานเก็บไว้ในเบราว์เซอร์ของเครื่องนี้เท่านั้น ไม่ได้ส่งขึ้นเซิร์ฟเวอร์ เปิดจากเครื่องอื่นไม่เห็น
                  และถ้าใช้เครื่องร่วมกับผู้อื่น ผู้ที่เปิดหน้านี้ในเบราว์เซอร์เดียวกันจะเห็นงานนี้ด้วย
                </p>
              </div>
              <Button tone="quiet" type="button" onClick={clearAll}>ล้างงานนี้</Button>
            </div>
            {saveFailed ? (
              <p className="form-error" role="alert">เบราว์เซอร์นี้เก็บงานไม่ได้ ปิดหน้าแล้วงานที่กรอกจะหาย</p>
            ) : null}
          </div>

          <nav className="escalation-k__steps" aria-label="ขั้นตอนการทำงาน">
            <ol>
              {STEPS.map((entry) => (
                <li key={entry.id}>
                  <button
                    type="button"
                    className={step === entry.id ? "escalation-k__step is-active" : "escalation-k__step"}
                    aria-current={step === entry.id ? "step" : undefined}
                    onClick={() => setStep(entry.id)}
                  >
                    <span className="escalation-k__step-number">{entry.id}</span>
                    {entry.label}
                  </button>
                </li>
              ))}
            </ol>
          </nav>

          {step === 1 ? <ContractStep contract={draft.contract} onChange={setContract} /> : null}
          {step === 2 ? (
            <FormulaStep
              formulaId={draft.formulaId}
              groupId={groupId}
              onGroup={setGroupId}
              onFormula={(formulaId) => setDraft((current) => ({ ...current, formulaId }))}
            />
          ) : null}
          {step === 3 ? <PeriodStep draft={draft} onChange={updatePeriod} onAdd={addPeriod} onRemove={removePeriod} /> : null}
          {step === 4 ? <IndexStep draft={draft} onChange={setIndex} /> : null}
          {step >= 5 ? (
            <ResultStep
              step={step as 5 | 6 | 7}
              draft={draft}
              periodId={effectivePeriodId}
              onPeriod={setSelectedPeriodId}
              onGo={setStep}
            />
          ) : null}

          <div className="escalation-k__pager">
            {step > 1 ? (
              <Button tone="quiet" type="button" onClick={() => setStep((step - 1) as Step)}>ย้อนกลับ</Button>
            ) : (
              <span />
            )}
            {step < 7 ? (
              <Button tone="primary" type="button" onClick={() => setStep((step + 1) as Step)}>ไปขั้นต่อไป</Button>
            ) : null}
          </div>
        </div>
      </div>
    </section>
  );
}

function Panel({ eyebrow, title, children }: { eyebrow: string; title: string; children: ReactNode }) {
  return (
    <div className="workspace-panel">
      <div className="workspace-panel__title">
        <div>
          <p className="eyebrow">{eyebrow}</p>
          <h2>{title}</h2>
        </div>
      </div>
      {children}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* ขั้น 1 ข้อมูลสัญญา                                                  */
/* ------------------------------------------------------------------ */

function MonthField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  const { year, month } = splitMonthKey(value);
  return (
    <fieldset className="escalation-k__month">
      <legend>{label}</legend>
      <select aria-label={`${label} เดือน`} value={month} onChange={(event) => onChange(joinMonthKey(year, event.target.value))}>
        <option value="">เลือกเดือน</option>
        {THAI_MONTH_FULL.map((name, index) => {
          const key = String(index + 1).padStart(2, "0");
          return (
            <option key={key} value={key}>
              {name}
            </option>
          );
        })}
      </select>
      <input
        aria-label={`${label} ปี พ.ศ.`}
        placeholder="ปี พ.ศ."
        inputMode="numeric"
        maxLength={4}
        value={year}
        onChange={(event) => onChange(joinMonthKey(event.target.value.replace(/\D/g, ""), month))}
      />
    </fieldset>
  );
}

function ContractStep({ contract, onChange }: { contract: ContractDraft; onChange: (patch: Partial<ContractDraft>) => void }) {
  const rules = resolveContractRules(contract);
  const value = parseBaht(contract.value);
  const valueInvalid = contract.value.trim() !== "" && !(value.ok && value.satang > 0n);
  const signedInvalid = contract.signedOn !== "" && isoToBuddhistDate(contract.signedOn) === null;
  const finalInvalid = contract.finalDeliveryOn !== "" && isoToBuddhistDate(contract.finalDeliveryOn) === null;
  const yearRange = `วันที่ต้องอยู่ในช่วงปี พ.ศ. ${MIN_BUDDHIST_YEAR}–${MAX_BUDDHIST_YEAR}`;

  return (
    <Panel eyebrow="ขั้นที่ 1" title="ข้อมูลสัญญา">
      <div className="quote-form work-plan__form">
        <label>
          เลขที่สัญญา
          <input value={contract.number} onChange={(event) => onChange({ number: event.target.value })} />
        </label>
        <label>
          ชื่องาน
          <input value={contract.title} onChange={(event) => onChange({ title: event.target.value })} />
        </label>
        <label>
          หน่วยงานผู้ว่าจ้าง
          <input value={contract.employer} onChange={(event) => onChange({ employer: event.target.value })} />
        </label>
        <label>
          ผู้รับจ้าง
          <input value={contract.contractor} onChange={(event) => onChange({ contractor: event.target.value })} />
        </label>
        <label>
          วงเงินตามสัญญา (บาท)
          <input
            value={contract.value}
            inputMode="decimal"
            className="work-plan__cell--money"
            aria-invalid={valueInvalid ? true : undefined}
            onChange={(event) => onChange({ value: event.target.value })}
          />
          {valueInvalid ? <small className="form-error">กรอกเป็นตัวเลขมากกว่าศูนย์ ทศนิยมไม่เกิน 2 ตำแหน่ง</small> : null}
        </label>
        <label>
          วันลงนามสัญญา
          <ThaiDateField value={contract.signedOn} onChange={(iso) => onChange({ signedOn: iso })} ariaLabel="วันลงนามสัญญา" />
          {signedInvalid ? <small className="form-error">{yearRange}</small> : null}
        </label>
        <MonthField label="เดือนที่เปิดซองประกวดราคา" value={contract.bidOpenedMonth} onChange={(next) => onChange({ bidOpenedMonth: next })} />
        {rules.baseMonthField === "medianApprovedMonth" ? (
          <MonthField
            label="เดือนที่เห็นชอบราคากลาง"
            value={contract.medianApprovedMonth}
            onChange={(next) => onChange({ medianApprovedMonth: next })}
          />
        ) : null}
        <label>
          วันส่งมอบงานงวดสุดท้าย (ไม่บังคับ)
          <ThaiDateField value={contract.finalDeliveryOn} onChange={(iso) => onChange({ finalDeliveryOn: iso })} ariaLabel="วันส่งมอบงานงวดสุดท้าย" />
          {finalInvalid ? <small className="form-error">{yearRange}</small> : null}
        </label>
      </div>

      <div className="escalation-k__rule">
        <h3>เดือนฐานที่ต้องใช้</h3>
        {rules.baseMonthRule ? (
          <>
            <p>
              <strong>{rules.baseMonthRule.label}</strong>
              {" — "}
              {rules.baseMonth ? formatMonthKey(rules.baseMonth) : "ยังไม่ได้กรอกเดือนนี้ให้ครบ"}
            </p>
            <p className="form-note">ตัดสินจากวันลงนามสัญญา · ที่มา: {rules.baseMonthRule.sourceRef}</p>
            {!rules.baseMonthRule.verified ? <p className="form-note escalation-k__warn">{UNVERIFIED_RULE}</p> : null}
          </>
        ) : (
          <p className="form-note">กรอกวันลงนามสัญญาก่อน ระบบจึงบอกได้ว่าเดือนฐานคือเดือนไหน</p>
        )}
        <p className="form-note">{screenRulebookNotes.triggerWarning}</p>
      </div>

      <div className="escalation-k__rule">
        <h3>กำหนดยื่นคำขอ</h3>
        <p>{screenMethod.claimWindowNote}</p>
        {!screenMethod.verified ? (
          <p className="form-note escalation-k__warn">ข้อความนี้ถอดจากภาพสแกนและยังไม่ได้รับรองการถอดเทียบต้นฉบับ ตรวจกับหนังสือฉบับจริงก่อนถือตาม</p>
        ) : null}
      </div>
    </Panel>
  );
}

/* ------------------------------------------------------------------ */
/* ขั้น 2 เลือกสูตร K                                                  */
/* ------------------------------------------------------------------ */

function LockChip({ lock }: { lock: FormulaLock }) {
  if (!lock.locked) return <span className="status-chip status-chip--ready">รับรองแล้วโดย {lock.certifiedBy}</span>;
  return <span className="status-chip status-chip--attention">{lock.reason === "formula_has_no_k" ? "ไม่มีสูตร K" : "ยังไม่รับรอง"}</span>;
}

function FormulaStep({
  formulaId,
  groupId,
  onGroup,
  onFormula
}: {
  formulaId: string;
  groupId: string;
  onGroup: (id: string) => void;
  onFormula: (id: string) => void;
}) {
  const formulas = screenFormulas.filter((formula) => formula.groupId === groupId);
  const selected = screenFormulas.find((formula) => formula.id === formulaId);
  const selectedGroup = screenGroups.find((group) => group.id === selected?.groupId);

  return (
    <Panel eyebrow="ขั้นที่ 2" title="เลือกสูตร K">
      <fieldset className="escalation-k__choices escalation-k__choices--groups">
        <legend>หมวดงาน</legend>
        {screenGroups.map((group) => (
          <label key={group.id} className={group.id === groupId ? "escalation-k__choice is-active" : "escalation-k__choice"}>
            <input type="radio" name="escalation-group" checked={group.id === groupId} onChange={() => onGroup(group.id)} />
            {group.no} {group.name}
          </label>
        ))}
      </fieldset>

      <fieldset className="escalation-k__choices">
        <legend>รายการ</legend>
        {formulas.map((formula) => (
          <label key={formula.id} className={formula.id === formulaId ? "escalation-k__choice is-active" : "escalation-k__choice"}>
            <input type="radio" name="escalation-formula" checked={formula.id === formulaId} onChange={() => onFormula(formula.id)} />
            <span>
              <strong>{formula.id}</strong> {formula.name}
              {formula.restrictedTo ? (
                <>
                  {" "}
                  <span className="status-chip status-chip--idle">เฉพาะ {formula.restrictedTo}</span>
                </>
              ) : null}
            </span>
          </label>
        ))}
      </fieldset>

      <p className="form-note">{screenMethod.multiTypeRule} แอปนี้ทำงานหนึ่งชุดต่อหนึ่งสูตร สัญญาที่มีงานหลายประเภทให้ทำทีละประเภท</p>

      {selected ? (
        <div className="escalation-k__formula">
          <h3>
            {selected.id} {selected.name}
          </h3>
          <p className="escalation-k__formula-meta">
            <LockChip lock={formulaLock(selected.id)} />
            {selectedGroup ? <span>หมวด {selectedGroup.name}</span> : null}
            <span>
              {screenSourceDocument} หน้า {selected.page}
            </span>
            {selected.restrictedTo ? <span className="status-chip status-chip--idle">เฉพาะ {selected.restrictedTo}</span> : null}
          </p>
          {formulaText(selected.id) ? (
            <p className="escalation-k__formula-text">{formulaText(selected.id)}</p>
          ) : (
            <>
              <p>{selected.rule}</p>
              <p className="form-note">รายการนี้ไม่มีสูตร K ในเอกสาร ระบบจึงไม่คำนวณให้</p>
            </>
          )}
          {selected.scope ? (
            <p>
              <strong>ขอบเขตงาน:</strong> {selected.scope}
            </p>
          ) : null}
          {selected.excludes ? (
            <p>
              <strong>ไม่รวม:</strong> {selected.excludes}
            </p>
          ) : null}
          {requiredVariables(selected.id).length > 0 ? (
            <div className="takeoff-table-wrap">
              <table className="takeoff-table">
                <thead>
                  <tr>
                    <th>ตัวแปร</th>
                    <th>ความหมาย</th>
                    <th>หมายเหตุ</th>
                  </tr>
                </thead>
                <tbody>
                  {requiredVariables(selected.id).map((variable) => (
                    <tr key={variable}>
                      <td>
                        {variable}t / {variable}o
                      </td>
                      <td>{screenVariables[variable].label}</td>
                      <td>{screenVariables[variable].note}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          <p className="form-note">
            ตัวห้อย t คือดัชนีเดือนที่ส่งมอบงวดงาน ตัวห้อย o คือดัชนีเดือนฐาน
          </p>
        </div>
      ) : (
        <p className="form-note">เลือกรายการที่ตรงกับประเภทงานของสัญญา</p>
      )}
    </Panel>
  );
}

/* ------------------------------------------------------------------ */
/* ขั้น 3 งวดงาน                                                       */
/* ------------------------------------------------------------------ */

const COMPARISON_WORD = { below: "ต่ำกว่า", equal: "เท่ากับ", above: "สูงกว่า" } as const;

function PeriodStep({
  draft,
  onChange,
  onAdd,
  onRemove
}: {
  draft: EscalationDraft;
  onChange: (id: string, patch: Partial<PeriodDraft>) => void;
  onAdd: () => void;
  onRemove: (id: string) => void;
}) {
  const summary = periodAmountSummary(draft);
  return (
    <Panel eyebrow="ขั้นที่ 3" title="งวดงาน">
      <p className="form-note">หลักเกณฑ์ส่วนต่างของแต่ละงวดตัดสินที่วันส่งมอบงวดนั้น งวดต่างกันในสัญญาเดียวจึงใช้เกณฑ์ต่างกันได้</p>
      {draft.periods.length === 0 ? (
        <p className="form-note">ยังไม่มีงวดงาน กดเพิ่มงวดงาน</p>
      ) : (
        <div className="takeoff-table-wrap">
          <table className="takeoff-table escalation-k__periods">
            <thead>
              <tr>
                <th>งวดที่</th>
                <th>รายการงาน</th>
                <th className="number-cell">ค่างานตามสัญญา (บาท)</th>
                <th>วันส่งมอบงวด</th>
                <th>ส่งมอบหลังพ้นอายุสัญญาโดยความผิดผู้รับจ้าง</th>
                <th>เกณฑ์ส่วนต่างที่ใช้</th>
                <th>ลบ</th>
              </tr>
            </thead>
            <tbody>
              {draft.periods.map((period) => {
                const amount = parseBaht(period.amount);
                const amountInvalid = period.amount.trim() !== "" && !(amount.ok && amount.satang > 0n);
                const dateInvalid = period.deliveredOn !== "" && isoToBuddhistDate(period.deliveredOn) === null;
                const rule = periodThreshold(period);
                return (
                  <tr key={period.id}>
                    <td>
                      <input className="work-plan__cell work-plan__cell--tiny" aria-label="งวดที่" value={period.no} onChange={(event) => onChange(period.id, { no: event.target.value })} />
                    </td>
                    <td>
                      <input className="work-plan__cell" aria-label="รายการงาน" value={period.description} onChange={(event) => onChange(period.id, { description: event.target.value })} />
                    </td>
                    <td className="number-cell">
                      <input
                        className="work-plan__cell work-plan__cell--number work-plan__cell--money"
                        aria-label="ค่างานตามสัญญา (บาท)"
                        inputMode="decimal"
                        value={period.amount}
                        aria-invalid={amountInvalid ? true : undefined}
                        onChange={(event) => onChange(period.id, { amount: event.target.value })}
                      />
                      {amountInvalid ? <small className="form-error">ตัวเลขมากกว่าศูนย์ ทศนิยมไม่เกิน 2 ตำแหน่ง</small> : null}
                    </td>
                    <td>
                      <ThaiDateField value={period.deliveredOn} onChange={(iso) => onChange(period.id, { deliveredOn: iso })} ariaLabel="วันส่งมอบงวด" />
                      {dateInvalid ? (
                        <small className="form-error">
                          วันที่ต้องอยู่ในช่วงปี พ.ศ. {MIN_BUDDHIST_YEAR}–{MAX_BUDDHIST_YEAR}
                        </small>
                      ) : null}
                      {deliveredBeforeSigning(draft.contract, period) ? (
                        <small className="form-note escalation-k__warn">วันส่งมอบอยู่ก่อนวันลงนามสัญญา ตรวจวันที่อีกครั้ง</small>
                      ) : null}
                    </td>
                    <td>
                      <label className="escalation-k__check">
                        <input
                          type="checkbox"
                          checked={period.lateByContractor}
                          onChange={(event) => onChange(period.id, { lateByContractor: event.target.checked })}
                        />
                        ล่าช้า
                      </label>
                    </td>
                    <td>
                      {rule ? (
                        <>
                          <strong>{rule.label}</strong> ร้อยละ {thresholdPercent(rule)}
                          <small className="escalation-k__source">{rule.sourceRef}</small>
                          {!rule.verified ? <small className="escalation-k__warn">{UNVERIFIED_RULE}</small> : null}
                        </>
                      ) : (
                        <small className="form-note">กรอกวันส่งมอบงวดก่อน</small>
                      )}
                    </td>
                    <td>
                      <Button tone="plain" type="button" onClick={() => onRemove(period.id)} aria-label={`ลบงวดที่ ${period.no}`}>
                        ลบ
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className="work-plan__row-actions">
        <Button tone="quiet" type="button" onClick={onAdd} disabled={draft.periods.length >= MAX_PERIODS}>
          เพิ่มงวดงาน
        </Button>
      </div>
      {draft.periods.length >= MAX_PERIODS ? <p className="form-note">ครบ {MAX_PERIODS} งวดแล้ว ซึ่งเป็นจำนวนสูงสุดที่เก็บได้</p> : null}
      {draft.periods.length > 0 ? (
        <p className="form-note">
          รวมค่างานทุกงวด {formatBaht(summary.totalSatang)} บาท
          {summary.contractSatang !== null && summary.comparison !== null
            ? ` ${COMPARISON_WORD[summary.comparison]}วงเงินตามสัญญา ${formatBaht(summary.contractSatang)} บาท`
            : ""}
          {summary.unreadable > 0 ? ` (ยังไม่นับ ${summary.unreadable} งวดที่ค่างานยังไม่ครบหรืออ่านไม่ได้)` : ""}
        </p>
      ) : null}
    </Panel>
  );
}

/* ------------------------------------------------------------------ */
/* ขั้น 4 ดัชนีราคา                                                    */
/* ------------------------------------------------------------------ */

function IndexStep({ draft, onChange }: { draft: EscalationDraft; onChange: (month: string, variable: string, value: string) => void }) {
  const variables = requiredVariables(draft.formulaId);
  const columns = requiredMonths(draft);
  const periodLabel = (id: string) => draft.periods.find((period) => period.id === id)?.no || "ไม่มีเลข";

  return (
    <Panel eyebrow="ขั้นที่ 4" title="ดัชนีราคา">
      <p className="form-note">
        กรอกค่าดัชนีเองจาก
        {" "}
        <a href={screenIndexSource.browseUrl} target="_blank" rel="noopener noreferrer">
          หน้าเผยแพร่ดัชนีของ{screenIndexSource.issuer}
        </a>
        {" "}
        ใช้ดัชนีฐานปี {screenMethod.indexBaseYearBE} · ทุกค่าในตารางนี้เป็นค่ากรอกมือ ตรวจกับหน้าเผยแพร่ก่อนใช้
      </p>
      {draft.formulaId === "" ? (
        <p className="form-note">เลือกสูตรที่ขั้นที่ 2 ก่อน ระบบจึงรู้ว่าต้องใช้ดัชนีตัวไหน</p>
      ) : variables.length === 0 ? (
        <p className="form-note">รายการที่เลือกไม่มีสูตร K จึงไม่มีดัชนีให้กรอก</p>
      ) : columns.length === 0 ? (
        <p className="form-note">กรอกวันลงนามสัญญา เดือนฐาน และวันส่งมอบงวดก่อน ระบบจึงรู้ว่าต้องกรอกดัชนีของเดือนไหน</p>
      ) : (
        <div className="takeoff-table-wrap">
          <table className="takeoff-table escalation-k__indices">
            <thead>
              <tr>
                <th>ดัชนี</th>
                {columns.map((column) => (
                  <th key={column.month} className="number-cell">
                    {formatMonthKey(column.month)}
                    <small className="escalation-k__hint">
                      {[column.isBase ? "เดือนฐาน" : "", column.periodIds.length > 0 ? `ส่งมอบงวด ${column.periodIds.map(periodLabel).join(", ")}` : ""]
                        .filter(Boolean)
                        .join(" · ")}
                    </small>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {variables.map((variable) => (
                <tr key={variable}>
                  <td>
                    <strong>{variable}</strong> {screenVariables[variable].label}
                    {screenVariables[variable].note ? <small className="escalation-k__hint">{screenVariables[variable].note}</small> : null}
                  </td>
                  {columns.map((column) => {
                    const raw = draft.indices[column.month]?.[variable] ?? "";
                    const parsed = parseIndexValue(raw);
                    const issue = !parsed.ok && parsed.reason !== "empty" ? INDEX_ISSUE[parsed.reason] : null;
                    return (
                      <td key={column.month} className="number-cell">
                        <input
                          className="work-plan__cell work-plan__cell--number escalation-k__index-input"
                          inputMode="decimal"
                          aria-label={`${variable} ${formatMonthKey(column.month)}`}
                          value={raw}
                          aria-invalid={issue ? true : undefined}
                          onChange={(event) => onChange(column.month, variable, event.target.value)}
                        />
                        <small className="escalation-k__manual">กรอกมือ</small>
                        {issue ? <small className="form-error">{issue}</small> : null}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

/* ------------------------------------------------------------------ */
/* ขั้น 5–7 ผลของงวด                                                   */
/* ------------------------------------------------------------------ */

function missingText(item: MissingItem, draft: EscalationDraft): string {
  switch (item.kind) {
    case "formula":
      return "ยังไม่ได้เลือกสูตร K";
    case "contract_signed_on":
      return "ยังไม่ได้กรอกวันลงนามสัญญา";
    case "base_month":
      return item.field === "bidOpenedMonth" ? "ยังไม่ได้กรอกเดือนที่เปิดซองประกวดราคา" : "ยังไม่ได้กรอกเดือนที่เห็นชอบราคากลาง";
    case "period":
      return draft.periods.length === 0 ? "ยังไม่มีงวดงาน" : "ยังไม่ได้เลือกงวด";
    case "period_amount":
      return "ค่างานตามสัญญาของงวดนี้ยังไม่ครบหรืออ่านไม่ได้";
    case "period_delivered_on":
      return "ยังไม่ได้กรอกวันส่งมอบงวดนี้";
    case "index":
      return `ดัชนี ${item.variable} เดือน${formatMonthKey(item.month)}${item.role === "base" ? " (เดือนฐาน)" : ""} ยังไม่ครบหรืออ่านไม่ได้`;
  }
}

function OutcomeView({ outcome, step, draft, onGo }: { outcome: PeriodOutcome; step: 5 | 6 | 7; draft: EscalationDraft; onGo: (step: Step) => void }) {
  const text = RESULT_STEP_TEXT[step];
  switch (outcome.kind) {
    case "locked":
      if (outcome.reason === "group_not_reviewed") {
        return (
          <div className="escalation-k__lock" role="status">
            <h3>ยังคำนวณค่า K ของหมวดนี้ไม่ได้</h3>
            <p>
              <strong>{outcome.detail}</strong>
            </p>
            <p>{LOCK_EXPLANATION}</p>
            <ul className="escalation-k__group-status">
              {groupLocks().map(({ group, lock }) => (
                <li key={group.id}>
                  <span>
                    {group.no} {group.name}
                  </span>
                  <span className={lock.locked ? "status-chip status-chip--attention" : "status-chip status-chip--ready"}>
                    {lock.locked ? "ยังไม่มีผู้รับรอง" : `รับรองแล้วโดย ${lock.certifiedBy}`}
                  </span>
                </li>
              ))}
            </ul>
            <p className="form-note">{text.whenCertified}</p>
          </div>
        );
      }
      if (outcome.reason === "formula_has_no_k") {
        return (
          <div className="escalation-k__lock" role="status">
            <h3>รายการนี้คำนวณค่า K ไม่ได้</h3>
            <p>{outcome.detail}</p>
            <p className="form-note">รายการนี้ไม่มีสูตร K ในเอกสาร ระบบจึงไม่คำนวณให้</p>
          </div>
        );
      }
      return (
        <div className="escalation-k__lock" role="status">
          <h3>งวดนี้ส่งมอบล่าช้าโดยความผิดผู้รับจ้าง</h3>
          <p>{outcome.detail}</p>
          <p className="form-note">แอปยังไม่คำนวณกรณีนี้ให้</p>
        </div>
      );
    case "incomplete":
      return (
        <div className="escalation-k__lock" role="status">
          <h3>ยังขาดข้อมูล</h3>
          <ul className="escalation-k__missing">
            {outcome.missing.map((item, index) => {
              const target = missingStep(item);
              return (
                <li key={`${item.kind}-${index}`}>
                  <Button tone="plain" type="button" onClick={() => onGo(target)}>
                    {missingText(item, draft)} — ไปขั้นที่ {target}
                  </Button>
                </li>
              );
            })}
          </ul>
        </div>
      );
    case "k_only":
    case "computed":
      return (
        <div className="escalation-k__lock" role="status">
          <h3>คำนวณได้แล้ว แต่ส่วนแสดงผลยังไม่เปิดใช้</h3>
          <p className="form-note">ส่วนแสดงผลของขั้นนี้จะเปิดเมื่อผ่านการตรวจในเบราว์เซอร์แล้ว</p>
        </div>
      );
  }
}

function ResultStep({
  step,
  draft,
  periodId,
  onPeriod,
  onGo
}: {
  step: 5 | 6 | 7;
  draft: EscalationDraft;
  periodId: string;
  onPeriod: (id: string) => void;
  onGo: (step: Step) => void;
}) {
  const outcome = evaluatePeriod(draft, periodId);
  return (
    <Panel eyebrow={`ขั้นที่ ${step}`} title={RESULT_STEP_TEXT[step].title}>
      {draft.periods.length > 0 ? (
        <div className="quote-form work-plan__form">
          <label>
            งวดที่จะดู
            <select value={periodId} onChange={(event) => onPeriod(event.target.value)}>
              {draft.periods.map((period, index) => (
                <option key={period.id} value={period.id}>
                  งวดที่ {period.no || index + 1}
                  {period.description ? ` ${period.description}` : ""}
                </option>
              ))}
            </select>
          </label>
        </div>
      ) : null}
      <OutcomeView outcome={outcome} step={step} draft={draft} onGo={onGo} />
    </Panel>
  );
}
