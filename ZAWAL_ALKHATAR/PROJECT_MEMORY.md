# ذاكرة مشروع زوال الخطر

آخر تحديث: مرحلة الخريطة وخدمات الخادم.

## منجز
- خريطة الحزم 1:1 من ملف الإحداثيات (شوارع وتقاطعات وانحناءات)، ومولدات المباني والبيت والقاعدة والسيارات والشخصيات.
- `lune run tools/bake` يبني كل النماذج إلى `assets/Models/*.rbxm`.
- خدمات الخادم كاملة في `src/server/Services`، ومفسّر القصة `src/server/Story/StoryRunner.luau`.

## غير مكتمل
- فصول القصة والحوارات، العميل كله (متحكمات وواجهات)، الاختبارات، ملفات rbxl/rbxlx، والتوثيق النهائي.

## التشغيل
1. تثبيت الأدوات: Rojo و Lune و Selene و StyLua (الإصدارات في `rokit.toml`).
2. `lune run tools/bake` ثم `rojo build -o builds/ZawalAlKhatar.rbxlx`.
