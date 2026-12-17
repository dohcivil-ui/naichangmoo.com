# syntax=docker/dockerfile:1
# Production image สำหรับ Hostinger VPS (ADR 0001) — Next.js standalone
FROM node:22-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH NEXT_TELEMETRY_DISABLED=1
RUN corepack enable
WORKDIR /app

# ---- deps: ลง dependency ครบ (รวม devDependencies ที่ build และ drizzle-kit ต้องใช้)
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --ignore-scripts

# ---- migrator: รัน drizzle-kit migrate กับฐานข้อมูล (ใช้ผ่าน compose profile "migrate")
FROM deps AS migrator
COPY drizzle.config.ts ./
COPY drizzle ./drizzle
COPY src/db ./src/db
CMD ["pnpm", "exec", "drizzle-kit", "migrate"]

# ---- builder
FROM deps AS builder
# NEXT_PUBLIC_* ถูกฝังตอน build จึงต้องส่งเป็น build arg ไม่ใช่ค่า runtime
ARG NEXT_PUBLIC_APP_URL
ARG NEXT_PUBLIC_AUTH_ENABLED=false
ENV NEXT_PUBLIC_APP_URL=$NEXT_PUBLIC_APP_URL \
    NEXT_PUBLIC_AUTH_ENABLED=$NEXT_PUBLIC_AUTH_ENABLED \
    DEPLOY_TARGET=hostinger
COPY . .
RUN pnpm build

# ---- runner
FROM node:22-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
# ถอดตัวจัดการแพ็กเกจที่มากับ image ของ Node ออก (2026-12-17) — ตอนรันใช้แค่ `node server.js` และ healthcheck
# ก็เรียก `node` ตรง ๆ · npm ที่ติดมามี cross-spawn, minimatch, brace-expansion รุ่นที่มีช่องโหว่ซ่อนอยู่ข้างใน
# ซึ่งเว็บไม่เคยเรียกใช้ แต่ยังนอนอยู่ใน image · ไม่มีของก็ไม่ต้องคอยไล่อัปเกรด
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn-v* \
      /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg \
    && groupadd --system --gid 1001 nodejs && useradd --system --uid 1001 --gid nodejs nextjs
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/public ./public
# ไฟล์ที่โค้ดอ่านด้วย readFile(process.cwd() + ...) ตอนรัน — standalone trace ไม่การันตีว่าจะติดมา
COPY --from=builder --chown=nextjs:nodejs /app/src/app/globals.css ./src/app/globals.css
COPY --from=builder --chown=nextjs:nodejs /app/docs/roadmap ./docs/roadmap
COPY --from=builder --chown=nextjs:nodejs /app/docs/handoff ./docs/handoff
USER nextjs
EXPOSE 3000
CMD ["node", "server.js"]
