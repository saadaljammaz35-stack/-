"""Arabic spelling of the street names that the source has in Latin letters only.
Transliterated for the signs; the original spelling stays in assets/MapSource/AlHazm-XZ.json."""
_RAW = """
Derab Road=طريق ديراب|Hamza Bin Abdulmuttallib=حمزة بن عبدالمطلب|Hamza Bin Abdulmuttabllib=حمزة بن عبدالمطلب|Al-Mashtal=المشتل|Al-Mashatal=المشتل
Ibn A'Bwad=ابن عبود|Ali Bin Al Naqeeb=علي بن النقيب|Mohammed Bin 'Awajan=محمد بن عوجان|Al Qaimia=القيمية|Al Noaman Ibn Bashir=النعمان بن بشير
Al-Hanaf Bin Khais=الأحنف بن قيس|Al Qalib=القليب|Al-Qamri=القمري|Al-Qamairi=القميري|Al-Qanade=القنادي|Ahmad Bin Mnae=أحمد بن منيع|Al-Darb=الدرب
Al-Hikma=الحكمة|Al Najma=النجمة|Tamim Bin Bashr=تميم بن بشر|Abu Waqad Al leesi=أبو واقد الليثي|Samak Bin Aos=سماك بن أوس|Hisham Bin Al As=هشام بن العاص
Al-Qawaid=القواعد|Abdullah Bin Yasir=عبدالله بن ياسر|Al Howeira=الحويرة|Al Difa=الدفاع|Al Khizemy=الخزيمي|Arak=أراك|Al Qatadah=القتادة|Jabal Al Ahdab=جبل الأحدب
Hasan Al Qaseer=حسن القصير|Bilal Bin Saad=بلال بن سعد|Hamad Bin Zaid=حماد بن زيد|Al-Qaitain=القيطين|Al Qatin=القطين|Al Qateel=القتيل|Al Makasab=المكاسب
Al Ramla=الرملة|Al Saraab=السراب|Ibn Al Shaheed=ابن الشهيد|Al-Matrai=المطري|Al Matrai=المطري|Al-Mazmar=المزمار|Al Maamoura=المعمورة|Al-Mahraq=المحرق
Al Raba'h=الرباح|Al Mahamel=المحامل|Al Mahamid=المحاميد|Al Muhareb=المحارب|Al Mahani=المهاني|Al Makhzoumi=المخزومي|Al Muheet=المحيط|Al Mahalah=المحالة
Hawareeyah=حوارية|Al Raqeem=الرقيم|Al Makhaled=المخالد|Al Mohammedi=المحمدي|Al Tamimya=التميمية|Al Mahars=المحارس|Al Mehdar=المحضار|Al Mahjar=المحجر
Al Mahboura=المحبورة|Al Mohayeda=المحايدة|Al Braida=البريدة|Al Mahdar=المحضر|Al Mehsaniya=المحسنية|Al Maratebi=المراتبي|Al Madahish=المداهيش|Al Marabie=المرابع
Al Makhwa=المخواة|Al Madana=المدانة|Al Madar=المدار|Al Makhil=المخيل|Al Madarat=المدارات|Al Madrah=المدرة|Al Madini=المديني|Al Mederi=المديري|Al Modawara=المدورة
Al Madid=المديد|Al Madiya=المادية|Ahmad AlWahaibi=أحمد الوهيبي|Abdul Razaq Al Qashmaee=عبدالرزاق القشمعي|Rodhat Al Khshm=روضة الخشم|Al Marshadia=المرشدية
Al Job=الجوب|Al Saraya=السرايا|Al Merwah=المروة|Al Markaba=المركبة|Al Marsafi=المرصفي|Al Ammar=العمار|Al Markab=المركب|Al Marfaq=المرفق|Shaafan=شعفان
Shaab Al Maeen=شعب المعين|Saad Al Ansari=سعد الأنصاري|Al Azhar Mosque=جامع الأزهر|Al Maraziq=المرازيق|Al Mersad=المرصاد|Al Marj=المرج|Al Nedal=النضال
Abu Madi=أبو ماضي|Abu Manjal=أبو منجل|Ismail Al Andulus=إسماعيل الأندلسي|Rahban=رهبان|Al Maramiya=المرامية|Al Marsa=المرسى|Idris Bin Othman=إدريس بن عثمان
Al Marashida=المراشدة|Shamsuddin Bin Moslem=شمس الدين بن مسلم|Amir Bin Amr=عامر بن عمرو|Al Mosir=المسير|Al Masour=المسور|Al Mosama=المسماة|Al Masil=المسيل
Nasser Bin Ammar=ناصر بن عمار|Al Masoudi=المسعودي|Al Meslema=المسلمة|Ibrahim Naji=إبراهيم ناجي|Al Hardha=الهردة|Youssef Bin Ahmad=يوسف بن أحمد
Abi Al Hasah Al Sahatbai=أبي الحصاة الصحابي|Ibrahim Al Asharee=إبراهيم الأشعري|Aban Bin Othman=أبان بن عثمان|Al Sadfa=الصدفة|Batihan=بطحان|Al Samaa=السماء
Al Markaz=المركز|Al Saud=السعود|Al Yamama=اليمامة|Baithan=بيثان|Al Tanifan=التنيفان|Al Efeihed=العفيهد|Al Mazari=المزاري|Al Mazhar=المزهر|Al Mazar=المزار
Al Masawer=المساور|Al Marwah=المروة|Al Marid=المريد|Al Marwan=المروان|Al Mereikha=المريخة|AL Mereeikheya=المريخية|Al Rabwan=الربوان|Al robeiq=الربيق
Al Namira=النميرة|Al Hussien Al Rabie=الحسين الربيع|Al Mostaweya=المستوية|Al Mostawa=المستوى|Al Mostajeda=المستجدة|Al Mazouna=المزونة|Al Masrouh=المسروح
Ibn Al Ahnaf=ابن الأحنف|Al Robeiq=الربيق|Al Waqit=الوقيت|Al Noamaniya=النعمانية|Al Mofasser=المفسر|Al Mela=الميلاء|Salim Bin Malhan=سليم بن ملحان
Al Misrab=المسراب|Al Kisay شارع=الكسائي|Al Saeb Ibn Othman=السائب بن عثمان
"""
ARABIC = dict(p.split("=") for line in _RAW.strip().splitlines() for p in line.split("|"))


def arabic(name):
    return ARABIC.get(name, name)
