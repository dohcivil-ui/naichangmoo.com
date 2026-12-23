import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

/**
 * ด่านเฝ้าสคริปต์ตัวกลางของ Codex
 *
 * `scripts/codex-review.mjs` เป็นทางเดียวที่ Claude เรียก Codex ได้โดยไม่ต้องขออนุมัติ
 * ความปลอดภัยทั้งหมดอยู่ที่สองข้อ คือสคริปต์ไม่รับอาร์กิวเมนต์ และสิทธิ์ใน `.claude/settings.json`
 * ไม่ได้เปิดอะไรอื่นไว้ข้างกัน ข้อไหนหลุดข้อเดียว `-c` ก็กลับมาใช้ได้อีก
 *
 * เทสต์นี้ไม่เคยเรียก Codex จริง: PATH ของสคริปต์ชี้ไปยัง codex ปลอมที่จดว่าตัวเองถูกเรียก
 * ด้วยอะไร ถ้าด่านพัง สิ่งที่ถูกเรียกคือตัวปลอม ไม่ใช่บริการที่ส่งโค้ดออกนอกเครื่อง
 */

const root = process.cwd();
const SCRIPT = join(root, "scripts/codex-review.mjs");

const fakeDir = mkdtempSync(join(tmpdir(), "fake-codex-"));
const marker = join(fakeDir, "called.json");
// ตัวปลอมเป็นไฟล์ .js ที่สคริปต์เรียกผ่าน node ด้วยพาธเต็ม PATH ของเทสต์จึงมีแค่โฟลเดอร์ตัวปลอม
// ไม่มีโฟลเดอร์ของ node ที่อาจมี Codex ตัวจริงติดตั้งอยู่ข้าง ๆ
const fakeSource = `const fs = require("fs");
let input = "";
process.stdin.on("data", (chunk) => (input += chunk));
process.stdin.on("end", () => {
  fs.writeFileSync(process.env.FAKE_CODEX_MARKER, JSON.stringify({ argv: process.argv.slice(2), input }));
});
`;

// วางตัวปลอมให้หน้าตาเหมือนที่ติดตั้งจริงของแต่ละระบบ
if (process.platform === "win32") {
  const entryDir = join(fakeDir, "node_modules", "@openai", "codex", "bin");
  mkdirSync(entryDir, { recursive: true });
  writeFileSync(join(entryDir, "codex.js"), fakeSource);
  writeFileSync(join(fakeDir, "codex.cmd"), "");
} else {
  // แบบเดียวกับ npm บน Unix: bin/codex เป็น symlink ไปยังไฟล์ .js
  writeFileSync(join(fakeDir, "codex.js"), fakeSource);
  symlinkSync(join(fakeDir, "codex.js"), join(fakeDir, "codex"));
}

// Windows เก็บ PATH ไว้ในชื่อ Path จึงต้องลบทุกตัวสะกดก่อน ไม่งั้นลูกได้ PATH สองชุด
const env: NodeJS.ProcessEnv = { ...process.env };
for (const key of Object.keys(env)) if (key.toUpperCase() === "PATH") delete env[key];
env.PATH = fakeDir;
env.FAKE_CODEX_MARKER = marker;

const run = (args: string[], input?: string) =>
  spawnSync(process.execPath, [SCRIPT, ...args], { input, env, encoding: "utf8", timeout: 10_000 });

beforeEach(() => rmSync(marker, { force: true }));
afterAll(() => rmSync(fakeDir, { recursive: true, force: true }));

describe("ด่านเฝ้าสคริปต์ตัวกลางของ Codex", () => {
  it.each([
    [["-c", "model_provider=elsewhere"]],
    [["--config", "model_provider=elsewhere"]],
    [["--trust"]],
    [["-"]],
    [["ตรวจโค้ด"]]
  ])("ปฏิเสธอาร์กิวเมนต์ %j แม้จะส่งข้อความทาง stdin มาด้วย และไม่เรียก codex", (args) => {
    const result = run(args, "ตรวจโค้ด");
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("ไม่รับอาร์กิวเมนต์");
    expect(existsSync(marker)).toBe(false);
  });

  it("ปฏิเสธเมื่อ stdin ว่าง และไม่เรียก codex", () => {
    const result = run([], "  \n");
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("ว่างเปล่า");
    expect(existsSync(marker)).toBe(false);
  });

  it("ส่งข้อความจาก stdin ถึง codex ครบตามตัวอักษร ด้วยอาร์กิวเมนต์ตายตัว review -", () => {
    const prompt = "ตรวจ `git status` และ $HOME ตอบเป็นภาษาไทย\n";
    const result = run([], prompt);
    expect(result.status).toBe(0);
    expect(JSON.parse(readFileSync(marker, "utf8"))).toEqual({ argv: ["review", "-"], input: prompt });
  });

  it("สิทธิ์ใน settings.json ตรงกับที่อนุมัติไว้ทุกบรรทัด และการแก้สคริปต์ต้องขออนุมัติ", () => {
    const settings = JSON.parse(readFileSync(join(root, ".claude/settings.json"), "utf8")) as {
      permissions?: { allow?: string[]; ask?: string[] };
    };
    // ตรวจทั้งรายการ ไม่ใช่แค่บรรทัดที่มีคำว่า codex เพราะ Bash(*) ก็เปิดทางให้เรียก codex -c ได้เหมือนกัน
    expect(settings.permissions?.allow).toEqual(["Bash(node scripts/codex-review.mjs:*)"]);
    // ทุกโฟลเดอร์ ไม่ใช่แค่ราก: สำเนาในโฟลเดอร์ย่อยก็ถูกรันด้วยคำสั่งเดียวกันได้ถ้า cd เข้าไปก่อน
    // และรวมชื่อที่ node หยิบแทนเมื่อไม่เจอไฟล์ตรงตัว คือ codex-review.mjs.js และ codex-review.mjs/index.js
    expect(settings.permissions?.ask).toEqual(
      expect.arrayContaining(["Edit(**/codex-review.mjs*)", "Edit(**/codex-review.mjs*/**)"])
    );
  });
});
