# آواکلاس (AvaClass)

کلاس مجازی **غیرمتمرکز**، بدون سرور پولی و بدون ثبت‌نام — با React + Tauri v2 برای ویندوز، مک، لینوکس و اندروید.

## معماری

- **فرانت‌اند:** React، TypeScript، Vite، Tailwind CSS، Lucide، فونت وزیرمتن (RTL کامل).
- **هسته بومی (`src-tauri`):** Rust + Tauri v2. دستور `get_system_stats` با `sysinfo` (پردازنده، رم، برق/باتری) و دستور `save_bytes` برای ذخیره فایل.
- **سیگنالینگ (`src/p2p/signaling.ts`):** MQTT روی WebSocket امن با پیام ماندگار (نقشه درخت و حضور) و LWT؛ جابه‌جایی خودکار بین بروکرها؛ پشتیبان Nostr و سرور WebSocket دلخواه (`tools/ws-relay.mjs`).
- **درخت P2P خودترمیم (`src/p2p/tree.ts`, `engine.ts`):** ضریب انشعاب `k=3`، گره‌های واسط بر اساس `NodeScorer`، والد رزرو، Heartbeat هر ۲ ثانیه، بازپخش مدیا با WebRTC.
- **مسیر برگشت صدا:** دانش‌آموز مجاز → اتصال Opus به معلم → میکس با Web Audio (`MediaStreamDestination`) → پخش روی درخت.
- **داده‌های کلاس:** تخته (reducer قطعی)، چت، فایل ۳۲ کیلوبایتی با SHA-256، حضور و غیاب، همه روی DataChannel.
- **هوش مصنوعی:** `src/modules/ai/aiHook.ts`.

## توسعه

```bash
npm install
npm run dev            # نسخه وب
npx tauri dev          # نسخه دسکتاپ
npx tauri build        # ساخت نصاب
```

## انتشار

با ارسال تگ `v*` ورک‌فلو `.github/workflows/release-all.yml` همه نسخه‌ها (ویندوز، مک، لینوکس، اندروید) را می‌سازد و در Releases منتشر می‌کند.
