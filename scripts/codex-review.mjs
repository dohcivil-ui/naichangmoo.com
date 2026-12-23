import { spawn } from "node:child_process";
import { accessSync, constants, existsSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * ทางเดียวที่ Claude เรียก Codex ตรวจโค้ดได้โดยไม่ต้องขออนุมัติ
 *
 * มีอยู่เพราะสิทธิ์ `Bash(codex review:*)` เดิมเปิดให้ต่ออาร์กิวเมนต์อะไรก็ได้ รวมถึง `-c`
 * ที่เปลี่ยนผู้ให้บริการโมเดลได้ ถ้า Claude โดนคำสั่งแฝงจากเนื้อหาที่อ่าน ก็ส่งซอร์สโค้ด
 * ออกไปที่อื่นได้โดยไม่มีใครเห็น (Codex ทักไว้เมื่อ 2026-12-23) · สิทธิ์ของ Claude Code
 * จับแค่ส่วนหน้าของคำสั่ง จึงล็อกอาร์กิวเมนต์ด้วยสิทธิ์ไม่ได้ ต้องปฏิเสธที่ตัวสคริปต์แทน
 *
 * สคริปต์นี้รับข้อความสั่งทาง stdin อย่างเดียว และเรียก `codex review -` ด้วยอาร์กิวเมนต์
 * ตายตัว ข้อความใน stdin ไปถึง Codex ในฐานะข้อความสั่ง ไม่มีทางกลายเป็นตัวเลือกของคำสั่ง
 *
 * ไม่ใช้ `--uncommitted` เพราะ codex-cli 0.180.0 ไม่ยอมให้ใช้คู่กับข้อความสั่ง
 * ขอบเขตของการตรวจจึงต้องเขียนไว้ในข้อความเอง
 */

const fail = (message) => {
  process.stderr.write(`codex-review: ${message}\n`);
  process.exit(2);
};

if (process.argv.length > 2) {
  fail("ไม่รับอาร์กิวเมนต์ใด ๆ — ส่งข้อความสั่งทาง stdin เท่านั้น เช่น node scripts/codex-review.mjs <<'EOF'");
}

// ไม่มีอะไรต่อเข้ามาทาง stdin แปลว่าลืมส่งข้อความ ถ้ารอต่อจะค้างอยู่อย่างนั้น
if (process.stdin.isTTY) fail("ไม่มีข้อความสั่งทาง stdin");

const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const prompt = Buffer.concat(chunks).toString("utf8");
if (!prompt.trim()) fail("ข้อความสั่งทาง stdin ว่างเปล่า");

/**
 * หา codex ที่ติดตั้งไว้จริง โดยไม่ผ่าน shell
 *
 * ถ้าเรียกผ่าน shell บน Windows `cmd.exe` จะค้นโฟลเดอร์ปัจจุบันก่อน PATH ไฟล์ `codex.cmd`
 * ที่วางไว้ในโปรเจกต์จะถูกรันแทนของจริง (Codex ทักไว้) · จึงไล่ PATH เอง ข้ามทุกโฟลเดอร์ที่เป็น
 * path สัมพัทธ์หรืออยู่ในโปรเจกต์ แล้วเรียกไฟล์ที่เจอด้วยพาธเต็ม
 */
function resolveCodex() {
  const project = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
  const insideProject = (dir) => {
    const relative = path.relative(project, path.resolve(dir));
    // เทียบ ".." ทั้งคำ ไม่ใช่สองตัวแรก ไม่งั้นโฟลเดอร์ในโปรเจกต์ชื่อ ..tools จะหลุดเป็นของนอก
    const leavesProject = relative === ".." || relative.startsWith(`..${path.sep}`);
    return !leavesProject && !path.isAbsolute(relative);
  };
  /**
   * ตำแหน่งจริงของไฟล์ เมื่อพิสูจน์ได้ว่าอยู่นอกโปรเจกต์เท่านั้น · หาตำแหน่งจริงไม่ได้ก็ถือว่า
   * ไม่น่าเชื่อ ไม่ใช่ใช้พาธเดิมไปก่อน เพราะพาธอย่าง `\\?\` ผ่าน existsSync แต่หลบการเทียบได้
   * และ junction หรือ symlink อาจชี้กลับเข้าโปรเจกต์
   */
  const trusted = (file) => {
    try {
      const target = realpathSync.native(file);
      return insideProject(target) ? null : target;
    } catch {
      return null;
    }
  };
  const isFile = (file) => statSync(file).isFile();
  // ถามระบบว่าผู้ใช้คนนี้รันได้ไหม ไม่ใช่ดูบิตของใครก็ได้ ไฟล์ 0744 ของคนอื่นจะได้ไม่ถูกเลือกแล้วล้มด้วย EACCES
  const isExecutable = (file) => {
    if (process.platform === "win32") return true;
    try {
      accessSync(file, constants.X_OK);
      return true;
    } catch {
      return false;
    }
  };

  const dirs = (process.env.PATH ?? "")
    .split(path.delimiter)
    .filter((dir) => dir && path.isAbsolute(dir) && !insideProject(dir) && trusted(dir));

  for (const dir of dirs) {
    // ติดตั้งผ่าน npm บน Windows: codex.cmd เป็นแค่ทางผ่านไปยังไฟล์ JS ข้าง ๆ
    const npmEntry = trusted(path.join(dir, "node_modules", "@openai", "codex", "bin", "codex.js"));
    if (process.platform === "win32" && existsSync(path.join(dir, "codex.cmd")) && npmEntry && isFile(npmEntry)) {
      return { command: process.execPath, args: [npmEntry] };
    }
    // ไดเรกทอรีหรือไฟล์ที่รันไม่ได้ชื่อ codex ไม่ใช่ตัวจริง ข้ามไปหาในโฟลเดอร์ถัดไปเหมือนที่ shell ทำ
    const binary = trusted(path.join(dir, process.platform === "win32" ? "codex.exe" : "codex"));
    if (!binary || !isFile(binary)) continue;
    if (binary.endsWith(".js")) return { command: process.execPath, args: [binary] };
    if (isExecutable(binary)) return { command: binary, args: [] };
  }
  return null;
}

const codex = resolveCodex();
if (!codex) fail("หา codex ที่ติดตั้งไว้นอกโปรเจกต์ไม่เจอใน PATH");

const child = spawn(codex.command, [...codex.args, "review", "-"], { stdio: ["pipe", "inherit", "inherit"] });

child.on("error", (error) => fail(`เรียก codex ไม่ได้: ${error.message}`));
child.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
child.stdin.end(prompt);
