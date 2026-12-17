# แผน: เข้าสู่ระบบด้วยลิงก์ทางอีเมล (magic link)

สถานะ: **ข้อ 1–2 (อัปเกรด better-auth 1.7.7 + migration 0018) ทำแล้วบน branch `fix/deps-security-2026-12`**
ทดสอบกับสำเนาฐานข้อมูลแล้ว · รอรัน migration บนฐานจริงและ deploy · ข้อ 3 เป็นต้นไป (เปิด magic link)
ยังไม่ลงมือ รอเจ้าของงานเคาะข้อ "ต้องตัดสินก่อนเริ่ม" · เขียน 2026-12-17

## ทำไมยังไม่ทำในรอบนี้

เว็บใช้ better-auth **1.7.1** ซึ่งมีช่องโหว่ที่ประกาศแล้วในปลั๊กอิน magic link
(และ oauth-proxy) · วันนี้เว็บไม่ได้เปิดปลั๊กอินทั้งสองตัว ช่องโหว่จึงยังไม่กระทบเว็บจริง
แต่**ถ้าเปิด magic link บน 1.7.1 เท่ากับเปิดประตูที่รู้กันอยู่แล้วว่าพัง** จึงต้องอัปเกรดก่อน

การอัปเกรดไม่ใช่แค่เปลี่ยนเลขรุ่น: ทดสอบแล้วเมื่อ 2026-12-17 ว่า better-auth **1.7.7 เลิกเขียน
ค่า `issuer` ลงตาราง `accounts`** แต่ฐานข้อมูลของเรายังบังคับ `accounts.issuer` เป็น NOT NULL
(migration `0007`) ผลคือ**สมาชิกใหม่สมัครไม่ได้** ("null value in column issuer violates
not-null constraint") · สมาชิกเดิมยังเข้าได้ เพราะ 1.7.7 ค้นบัญชีด้วย `provider_id + account_id`
ซึ่งมีครบอยู่แล้ว · รอบนั้นจึงถอยกลับ 1.7.1

## ขั้นตอน

### 1. อัปเกรด better-auth เป็น 1.7.7 (หรือรุ่นใหม่กว่าที่แก้ช่องโหว่แล้ว)

- `better-auth` และ `@better-auth/drizzle-adapter` ต้องขยับพร้อมกันเป็นรุ่นเดียวกัน
- อ่าน changelog ช่วง 1.7.2–1.7.7 ทั้งหมดก่อน โดยเฉพาะเรื่อง account linking, issuer,
  และรูปแบบ `socialProviders` (ปุ่ม LINE/Apple ที่เพิ่มรอบนี้ใช้ getter อ่าน `clientSecret`
  ของ Apple ทุกครั้ง — เทสต์ `apple-client-secret.test.ts` ข้อสุดท้ายจะบอกถ้ารุ่นใหม่เลิกอ่านสด)
- Dependabot มี branch ของ better-auth กับ drizzle-adapter ค้างอยู่ ใช้เป็นจุดตั้งต้นได้

### 2. Migration ปลด NOT NULL ของ `accounts.issuer`

```sql
ALTER TABLE "accounts" ALTER COLUMN "issuer" DROP NOT NULL;
```

- แก้ `src/db/schema.ts` ให้ `issuer: text("issuer")` (ไม่มี `.notNull()`) แล้วสร้าง migration
  ด้วย `drizzle-kit generate` ให้ได้ไฟล์ลำดับถัดไป (ตอนนี้ล่าสุดคือ `0017`) พร้อม snapshot ใน `drizzle/meta`
- **ยังไม่ลบคอลัมน์** เก็บค่าเดิมไว้ ถ้าต้องถอยกลับ 1.7.1 ค่าในแถวเดิมยังครบ ·
  แต่แถวที่ 1.7.7 สร้างใหม่จะเป็น NULL ถ้าถอยกลับต้องเติมก่อน (ดูหัวข้อถอยกลับ)
- แก้คอมเมนต์ใน `schema.ts` บรรทัด issuer ที่บอกว่า "required by the library" ให้ตรงความจริงใหม่
- migration ต้องรันได้ซ้ำโดยไม่พัง และรันกับฐานที่มีข้อมูลจริงได้ (DROP NOT NULL ไม่แตะแถว)

### 3. เปิดปลั๊กอิน magic link

- ใน `src/server/auth.ts` เพิ่ม `magicLink({ sendMagicLink, expiresIn: 600, storeToken: "hashed" })`
  - `storeToken: "hashed"` เก็บ token แบบแฮชในตาราง `verifications` ใครเปิดฐานข้อมูลได้ก็เอา token ไปใช้ไม่ได้
  - อายุลิงก์ 10 นาที ใช้ได้ครั้งเดียว
  - ตั้ง rate limit ของ `/sign-in/magic-link` ต่ออีเมลและต่อ IP (กันคนยิงอีเมลใส่คนอื่น)
- ฝั่งเบราว์เซอร์เพิ่ม `magicLinkClient()` ใน `src/lib/auth-client.ts`
- หน้า `/sign-in` เพิ่มช่องกรอกอีเมล + ปุ่ม "ส่งลิงก์เข้าสู่ระบบ" ใต้ปุ่ม Google/LINE/Apple
  แสดงเฉพาะเมื่อตั้งค่าบริการส่งอีเมลแล้ว (ใช้แบบเดียวกับ `configuredSignInProviders`)
  - ข้อความหลังกดต้องเหมือนกันเสมอ ไม่ว่าอีเมลนั้นมีบัญชีหรือไม่ ("ถ้าอีเมลนี้ถูกต้อง เราส่งลิงก์ไปแล้ว")
    กันคนใช้หน้าเราไล่เช็กว่าใครเป็นสมาชิก
- callbackURL ผ่าน `safeCallbackPath` เหมือนปุ่มอื่น
- เนื้ออีเมลเป็นภาษาไทย บอกชัดว่าใครขอ (เวลา, ขอจากเว็บ www.naichangmoo.com) และ "ถ้าไม่ได้ขอ ไม่ต้องทำอะไร"

### 4. บริการส่งอีเมล (ต้องเลือกหนึ่งตัว)

| ตัวเลือก | ฟรี | จุดเด่น | ข้อควรรู้ |
|---|---|---|---|
| **Resend** (แนะนำ) | 3,000 ฉบับ/เดือน, 100/วัน | ตั้งง่าย มี SDK สำหรับ Node, ส่งตรงจากโดเมนเรา | ต้องยืนยันโดเมนด้วย DNS |
| AWS SES | ~0.10 USD ต่อ 1,000 ฉบับ | ถูกที่สุดเมื่อส่งเยอะ | ตอนแรกอยู่ใน sandbox ต้องขอออกก่อนส่งหาคนนอก, ตั้งค่ายุ่งกว่า |
| Postmark | ทดลอง 100 ฉบับ/เดือน | ส่งถึงกล่องจดหมายดีมาก เน้นอีเมลระบบ | แบบจ่ายเริ่ม ~15 USD/เดือน |
| SMTP ของ Google Workspace / Gmail | มีอยู่แล้วถ้าใช้ Workspace | ไม่ต้องสมัครที่ใหม่ | จำกัดจำนวนต่อวัน, ต้องใช้ App Password, ไม่เหมาะกับปริมาณมาก |

ไม่ว่าเลือกตัวไหน ต้องตั้ง DNS ของ naichangmoo.com:
- **SPF** (TXT) อนุญาตผู้ให้บริการส่งแทนเรา
- **DKIM** (TXT/CNAME ตามที่ผู้ให้บริการให้มา)
- **DMARC** (TXT `_dmarc`) เริ่มที่ `p=none` ดูรายงานสักสัปดาห์ แล้วค่อยขยับเป็น `quarantine`
- ผู้ส่งแนะนำ `no-reply@naichangmoo.com` หรือ `login@naichangmoo.com`

ค่าที่ต้องเพิ่มใน `.env` (ตัวอย่างกรณี Resend · ห้ามใส่ค่าจริงในไฟล์ใดในเรพอ):
- `RESEND_API_KEY=`
- `AUTH_EMAIL_FROM=` เช่น `นายช่างหมู <login@naichangmoo.com>`

### 5. ก่อนรัน migration บนเว็บจริง

1. สำรองฐานข้อมูลด้วยมือหนึ่งรอบ (`/usr/local/sbin/naichangmoo-db-backup`) แล้วตรวจว่าไฟล์ใหม่อยู่ใน `/var/backups/naichangmoo`
2. ติดป้าย image ปัจจุบันเป็น `naichangmoo-web:rollback-<วันที่>`
3. build image ใหม่ → `docker compose --profile migrate run --rm migrate` → `docker compose up -d web`

### 6. ทดสอบ

- เทสต์อัตโนมัติ: สมาชิกใหม่สมัครผ่าน Google ได้บน 1.7.7 (ข้อที่พังรอบที่แล้ว), magic link ส่งอีเมลจริงผ่าน
  ตัวส่งจำลอง, token ใช้ซ้ำไม่ได้, หมดอายุแล้วใช้ไม่ได้, callbackURL ภายนอกถูกปัด
- ทดสอบมือบนเว็บจริงหลัง deploy: สมาชิกเดิมเข้า Google ได้ · บัญชีใหม่สมัคร Google ได้ ·
  ขอลิงก์ทางอีเมลแล้วเข้าได้ · อีเมลไม่ตกถังขยะใน Gmail และ Outlook · เปิด `/admin` ได้

### 7. ถอยกลับ

- โค้ด: `docker tag naichangmoo-web:rollback-<วันที่> …` แล้ว `docker compose up -d web`
- ฐานข้อมูล: ถ้ามีแถว `accounts` ที่ issuer เป็น NULL (สร้างโดย 1.7.7) ต้องเติมก่อนใช้ 1.7.1 ต่อ:
  `UPDATE accounts SET issuer = 'https://accounts.google.com' WHERE provider_id='google' AND issuer IS NULL;`
  (และ line → `https://access.line.me`, apple → `https://appleid.apple.com`)
  **ไม่ต้อง** ใส่ NOT NULL กลับ 1.7.1 ทำงานได้ทั้งสองแบบ

## ต้องตัดสินก่อนเริ่ม

1. ใช้บริการส่งอีเมลตัวไหน (แนะนำ Resend)
2. อีเมลผู้ส่ง
3. อนุญาตให้คนที่ไม่เคยมีบัญชี **สมัครใหม่**ด้วย magic link ได้เลย หรือให้ใช้ได้เฉพาะอีเมลที่เคยสมัครผ่าน Google/LINE/Apple แล้ว
   (ถ้าเปิดสมัครด้วยอีเมล ชื่อของสมาชิกจะว่าง ต้องมีที่ให้กรอกชื่อ)
4. บัญชีที่สมัคร Google ด้วยอีเมลเดียวกัน ให้ผูกเป็นคนเดียวกันอัตโนมัติหรือไม่ (แนะนำ: ผูก เพราะทั้งสองทางยืนยันความเป็นเจ้าของอีเมลแล้ว)
