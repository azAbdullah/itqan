# النشر

لا يُنفّذ أي بند إلا بقرار صاحب المشروع. كلمات السر والمفاتيح يدخلها بنفسه ولا تُكتب في أي ملف أو محادثة.

## قبل البدء
- [ ] تحقق بخطوتين ورموز استرداد لحسابي Google وCloudflare.
- [ ] فتح `accounts.google.com` و`oauth2.googleapis.com` و`dash.cloudflare.com` من شبكتك وشبكة هاتفك.
- [ ] `npm run typecheck` و`npm test` و`npm audit --omit=dev`.
- [ ] عدم طلب بطاقة عند إنشاء حساب Cloudflare على الخطة المجانية.

## 1. Cloudflare
1. أنشئ حسابًا بنفسك، ثم في المشروع: `npx.cmd wrangler login --scopes account:read user:read workers_scripts:write d1:write` (لا تستعمل `login` وحده: يمنح الفوترة).
2. `npx wrangler d1 create itqan`، وضع `database_id` الناتج في `wrangler.toml`.
3. اختر اسم العنوان: `https://<الاسم>.<حسابك>.workers.dev`.

## 2. Google
1. مشروع جديد في Google Cloud Console، وشاشة موافقة بالنطاقات الأساسية فقط (openid, email, profile).
2. عميل OAuth من نوع Web، وعنوان الرجوع: `https://itqan.itqanapp.workers.dev/auth/callback` حرفيًا.
3. انشره من Testing إلى Production، وراجع إن طلب رابط سياسة خصوصية.

## 3. الأسرار (تكتبها أنت عند السؤال)
`npx wrangler secret put` لكل من: `GOOGLE_CLIENT_ID` و`GOOGLE_CLIENT_SECRET` و`ADMIN_SUB`.
لا يُضبط `DEV_LOGIN` أبدًا. `ADMIN_SUB` هو معرّف `sub` لحساب Google: يُعرف بعد أول دخول. لأول دخول تُضاف دعوتك:
`npx wrangler d1 execute itqan --remote --command "INSERT INTO invites (email, created_at) VALUES ('<بريدك بحروف صغيرة>', 0)"`
ثم بعد الدخول: `SELECT sub FROM users`، وضعه في `ADMIN_SUB`.

## 4. النشر (الترحيل قبل الكود دائمًا)
1. `npx wrangler d1 migrations apply itqan --remote`
2. `npm run build`
3. `npx wrangler deploy`

## 5. نقل حسابك المحلي
1. ادخل مرة واحدة في الموقع المنشور بحسابك، ولا تكمل الإعداد.
2. `node tools/transfer.mjs admin@example.test <بريدك>`
3. `npx wrangler d1 execute itqan --remote --file private/transfer.sql`
4. قارن ورد اليوم والمحفوظ والسجل، ثم أوقف استعمال النسخة المحلية.

## 6. التحقق بعد النشر
- [ ] `/auth/dev` مرفوض، و`/api/me` بلا دخول 401، ورؤوس الحماية موجودة.
- [ ] زمن المعالجة في لوحة Cloudflare أقل من 10ms لـ `/api/me` والإتمام والمهمة المجدولة.
- [ ] أندرويد: تثبيت، دخول، إتمام، انقطاع نت، تحديث نسخة.
- [ ] تصدير ثم نسخة: `npx wrangler d1 export itqan --remote --output private/backup.sql`، وتجربة استعادة محليًا.
- [ ] مواقيت مدينتك مقابل جدول محلي.

## الرجوع
`npx wrangler rollback` يعيد الكود لا القاعدة. الترحيلات إضافية، فالأفضل إصلاح للأمام. خذ نسخة قبل كل ترحيل.
