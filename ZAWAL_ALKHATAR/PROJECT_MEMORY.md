# ذاكرة المشروع

للاستكمال في جلسة جديدة. اقرأ هذا الملف ثم `DEVELOPMENT_STATUS.md` و`TEST_REPORT.md`.

## المنجز
كل الأنظمة المطلوبة مبرمجة، والقصة تُلعب كاملة في المحاكي، و٢٧ فحصًا ناجحًا.

## الأنظمة التي تعمل
الخريطة، البيت، القصة، الإنذار، السيارات، المرور، الجوال، الاقتصاد، الرتب، الشخصيات، الطقس، الرسوم، الحفظ.

## غير المكتمل
- لم تُفتح اللعبة في Studio: الفيزياء والرسم والبث والأداء غير مجربة.
- الأصوات غير مرفوعة (`AudioConfig` فيه `id = ""`).
- لا دبلجة.
- فصول المستخدم الأصلية غير متوفرة، والحالية بديل من تأليف المطور.

## الملفات المهمة
- `src/server/Story/StoryRunner.luau` و`StepHandlers.luau`: مفسّر الفصول. كل فصل بيانات في `Story/Chapters`.
- `src/shared/Utilities/ServiceLoader.luau`: ترتيب التشغيل حسب التبعيات.
- `src/shared/Utilities/RoadNetwork.luau` و`TrafficGraph.luau` و`TrafficSim.luau`: الشوارع والمرور.
- `src/world/AlHazm/WorldBuilder.luau`: يجمع العالم. `tools/bake.luau` يحفظه في `assets/Models`.
- `tools/map/build_map.py`: من ملف الإحداثيات إلى بيانات اللعبة.
- `src/client/Visuals`: `MeshLibrary` يحوّل الشبكات المضغوطة إلى MeshPart، و`CarVisual` و`PersonVisual` يلبّسانها فوق القطع المبنية.
- `src/shared/Config/BodyRig.luau`: مقاسات العظام. نفس الأرقام في `tools/mesh/figure.py`، وأي تغيير لازم يكون في الاثنين.
- `tools/mesh`: يبني شبكات السيارات والناس. `build_people.py` يحتاج مجلد بيانات MakeHuman (CC0)، والناتج محفوظ في `src/shared/Meshes`.
- `tests/runtime`: محاكي Roblox. `tests/run.sh` يشغّل كل شي.

## التشغيل
```sh
lune run tools/bake
rojo build -o builds/ZawalAlKhatar.rbxl
tests/run.sh           # حوالي ثلاث دقائق، أو tests/run.sh quick
lune run tests/story good 3-5 --verbose --shots=tmp/film   # قصة مع لقطات المشاهد
```
الأدوات وإصداراتها في `rokit.toml`.

## قواعد لازم تنحفظ
- 1 stud = 0.28 متر، X شرق وZ جنوب، ولا يُغيّر موقع أي شارع.
- إشعار OpenStreetMap يبقى ظاهرًا في اللعبة.
- لا نشر ولا شراء بدون إذن صاحب المشروع.
- لا يُكتب حفظ افتراضي فوق حفظ فشل تحميله.
- القاعدة والدفاع خياليان، والصفارة لا تشبه أي نغمة وطنية.

## ملاحظات تقنية
- الشبكات تُبنى على جهاز اللاعب فقط. الخادم يعلن الشكل بخصائص على النموذج (`Outfit` و`Face` و`Skin`...) ويزيد `Dress` عند كل تغيير.
- القطع المبنية تبقى دائمًا تحت الشبكات كبديل، فلا تُحذف.
- الدوال في الخدمات تُكتب `function X.Method(self: any, ...)` حتى يقبلها المحلل.
- StyLua أحيانًا يحتاج تشغيلًا ثانيًا حتى يستقر.
- المحلل عنده إنذار كاذب معروف (`~(false?)`) يتجاهله `tests/run.sh`.

## الخطوة التالية
نتائج أول تجربة في Studio، ثم ضبط القيادة والأداء.
