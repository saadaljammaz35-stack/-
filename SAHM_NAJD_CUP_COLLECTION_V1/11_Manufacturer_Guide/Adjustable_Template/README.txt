SAHM - ROOTS OF NAJD : ADJUSTABLE CUP TEMPLATE (provisional)
سهم - من نجد : القالب القابل للتعديل (مبدئي)
------------------------------------------------------------

عربي
القوالب الحالية مبنية على مقاسات مبدئية. عند وصول قالب المصنع:
1. افتح factory_cup.json واكتب أبعاد كوب المصنع بالملّيمتر:
   rim قطر الفوهة الخارجي / base قطر القاعدة الخارجي / H ارتفاع الكوب
   roll قطر لفة الحافة / t سماكة الورق
   glue_overlap عرض لسان اللصق / rim_curl_allowance الزيادة التي تُلف في الحافة / base_skirt الزيادة التي تُثنى في القاعدة
2. ثبّت المكتبات:  pip install -r requirements.txt   (بايثون 3.12)
3. شغّل لكل مقاس:  python code/build_vectors.py OUTPUT 12oz factory_cup.json
تخرج ملفات الرسمة والقالب والفصل اللوني كلها على الأبعاد الجديدة خلال دقيقة إلى دقيقتين لكل مقاس.
إذا ظهرت كلمة WARNING فنِسب الكوب مختلفة عن التصميم، ويلزم إعادة تكوين المشهد لهذا المقاس، لا تمديده.
النتيجة تبقى مبدئية حتى تُطابَق مع قالب المصنع وتُعتمد بتجربة طباعة.

English
The current templates use provisional dimensions. When the factory template arrives:
1. Open factory_cup.json and enter the factory cup in millimetres:
   rim = outer rim diameter, base = outer base diameter, H = cup height, roll = rim roll diameter, t = board thickness,
   glue_overlap = glue flap, rim_curl_allowance = board curled into the rim, base_skirt = board folded into the base
2. Install the libraries:  pip install -r requirements.txt   (Python 3.12)
3. Run once per size:  python code/build_vectors.py OUTPUT 12oz factory_cup.json
Artwork, dieline and separations are rebuilt on the new dimensions, in one to two minutes per size.
A WARNING means the cup has other proportions than the design: recompose the scene for it, do not stretch it.
The result stays provisional until it matches the factory die and a press proof is approved.

Fonts: Noto Sans Arabic and Nunito, SIL Open Font License (licence texts are in fonts/).
