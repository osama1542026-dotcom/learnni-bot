# learnni-bot — بوت «علمني»

Cloudflare Worker + Telegram Bot API، بنفس نمط بوت المكتبة (maktabty-book-bot).

## الملفات
- `worker.js` — البوت (webhook + التنقل + إرسال الدرس + صفحة المشغل).
- `content.js` — بيانات المحتوى (مجالات ← مراحل ← دروس + ملخصات).
- `wrangler.jsonc` — إعداد النشر.

## الأسرار (Worker secrets)
- `BOT_TOKEN` — توكن البوت من BotFather (بيتسجل من لينك الـvault، مش في الكود).
- `WEBHOOK_SECRET` — أي نص عشوائي طويل، بيتحط كـsecret وكـheader في تليجرام.
- `ALLOWED_USER_IDS` — (اختياري) أرقام تليجرام المسموح لها، مفصولة بفاصلة.

## خطوات النشر
1. رفع الملفات على مستودع GitHub جديد باسم `learnni-bot`.
2. إنشاء Worker جديد مربوط بالمستودع في Cloudflare (أو `wrangler deploy`).
3. إضافة KV namespace وربطه بـ`STATE` (بيخزن آخر درس لكل مستخدم).
4. إضافة الأسرار التلاتة من Settings → Variables.
5. فتح `https://<worker>.workers.dev/setup` مرة واحدة لتسجيل الـwebhook.
6. فحص: `GET /health` بيرجع البيلد وعدد المجالات والدروس.

## ملاحظات تصميم
- الكيبورد كله ردود (reply keyboard)، من غير إنلاين.
- رسالة الدرس فيها لينك يوتيوب بمعاينة كبيرة مفعّلة، فالضغط عليه بيشغّل الفيديو في مشغل تليجرام.
- صفحة `/play?l=<video_id>` فيها مشغل يوتيوب مدمج (لو حبينا زرار Web App).
- مفيش تحميل ولا رفع للفيديو (حقوق + حجم).
