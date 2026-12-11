// ─────────────────────────────────────────────────────────────
//  إعدادات المقهى — غيّر هنا اسم الكوفي وبياناته ومنيوه
// ─────────────────────────────────────────────────────────────
export const CONFIG = {
  name: 'نديم',                  // اسم الكوفي (يظهر في الشعار والعناوين)
  nameEn: 'NADEEM',
  kind: 'قهوة مختصة وحلا',
  place: 'الرياض — حي الياسمين', // المدينة والحي
  address: 'طريق الأمير محمد بن سعد، حي الياسمين، الرياض',
  mapsUrl: 'https://maps.google.com/?q=24.82,46.64',
  phone: '0555555555',           // رقم الاتصال
  whatsapp: '966555555555',      // رقم الواتساب بالصيغة الدولية بدون +
  instagram: 'https://instagram.com/',
  tiktok: 'https://tiktok.com/',
  currency: 'ر.س',
  ticketPrefix: 'N',             // بادئة أرقام الانتظار: N-01, N-02 …
  loyaltyGoal: 8,                // عدد الأختام للحصول على مشروب مجاني
  timezone: 'Asia/Riyadh',
  utcOffset: '+03:00',
  storageKey: 'nadeem',

  // أوقات الدوام: 0 = الأحد … 6 = السبت. الإغلاق بعد منتصف الليل مسموح (مثل 01:00)
  hours: [
    { day: 0, open: '06:00', close: '01:00' },
    { day: 1, open: '06:00', close: '01:00' },
    { day: 2, open: '06:00', close: '01:00' },
    { day: 3, open: '06:00', close: '01:00' },
    { day: 4, open: '06:00', close: '02:00' },
    { day: 5, open: '13:00', close: '02:00' },
    { day: 6, open: '06:00', close: '01:00' },
  ],

  // مواعيد الحجز المتاحة كل يوم
  booking: { from: '16:00', to: '23:30', stepMinutes: 30, maxParty: 10, daysAhead: 7 },

  // القيم الافتراضية للإعدادات (تتعدّل من لوحة الإدارة)
  defaults: {
    queue_open: true,
    ordering_open: true,
    booking_open: true,
    grace_minutes: 5,       // مهلة الحضور بعد نداء العميل قبل الإلغاء التلقائي
    minutes_per_party: 6,   // متوسط الدقائق لكل مجموعة في الانتظار
    prep_minutes: 5,        // وقت تحضير الطلب المسبق
    slot_capacity: 6,       // عدد الطاولات المتاحة للحجز في كل موعد
    notice: '',             // شريط إعلان أعلى الموقع (اتركه فارغًا لإخفائه)
  },

  // ربط قاعدة البيانات (Supabase). اتركها فارغة للوضع التجريبي داخل المتصفح.
  supabase: {
    url: '',
    anonKey: '',
  },

  // الوضع التجريبي فقط: رموز الدخول للوحات. لا تُستخدم بعد ربط Supabase.
  demoPins: { staff: '1234', admin: '0000' },

  categories: [
    { id: 'hot', name: 'قهوة حارة' },
    { id: 'cold', name: 'مشروبات باردة' },
    { id: 'sweets', name: 'حلا ومخبوزات' },
  ],

  // المنيو الافتراضي (art: hot | iced | cake | croissant | cookie | dallah)
  menu: [
    { id: 'espresso', category: 'hot', name: 'إسبريسو', description: 'شوت مركّز من محصول اليوم', price: 9, art: 'hot', color: '#5b3a26', featured: false },
    { id: 'cortado', category: 'hot', name: 'كورتادو', description: 'إسبريسو مع حليب مبخّر بنفس الكمية', price: 14, art: 'hot', color: '#9a6a45', featured: false },
    { id: 'flat-white', category: 'hot', name: 'فلات وايت', description: 'دبل شوت مع حليب ناعم', price: 16, art: 'hot', color: '#b4875f', featured: true },
    { id: 'latte', category: 'hot', name: 'لاتيه', description: 'إسبريسو وحليب كريمي ورغوة خفيفة', price: 17, art: 'hot', color: '#c9a27e', featured: false },
    { id: 'v60', category: 'hot', name: 'قهوة مقطّرة V60', description: 'محصول إثيوبي بنكهات زهرية وتوتية', price: 19, art: 'hot', color: '#7a4b2c', featured: true },
    { id: 'saudi-coffee', category: 'hot', name: 'قهوة سعودية', description: 'دلّة صغيرة بالهيل والزعفران مع تمر', price: 22, art: 'dallah', color: '#d9b45a', featured: false },
    { id: 'iced-spanish', category: 'cold', name: 'سبانش لاتيه بارد', description: 'إسبريسو وحليب محلّى بالكراميل', price: 19, art: 'iced', color: '#c08a5b', featured: true },
    { id: 'iced-latte', category: 'cold', name: 'آيس لاتيه', description: 'إسبريسو على حليب بارد وثلج', price: 18, art: 'iced', color: '#b98d68', featured: false },
    { id: 'cold-brew', category: 'cold', name: 'كولد برو', description: 'منقوعة ١٨ ساعة، ناعمة وقليلة الحموضة', price: 17, art: 'iced', color: '#4a2d1c', featured: false },
    { id: 'iced-matcha', category: 'cold', name: 'ماتشا لاتيه بارد', description: 'ماتشا ياباني مع حليب', price: 21, art: 'iced', color: '#8fae6b', featured: false },
    { id: 'date-cake', category: 'sweets', name: 'كيكة التمر', description: 'دافئة مع صوص التوفي', price: 18, art: 'cake', color: '#7b4a2a', featured: true },
    { id: 'san-sebastian', category: 'sweets', name: 'سان سباستيان', description: 'تشيز كيك محروق مع صوص بستاشيو', price: 24, art: 'cake', color: '#e7c48d', featured: false },
    { id: 'croissant', category: 'sweets', name: 'كرواسون زبدة', description: 'مخبوز كل صباح', price: 12, art: 'croissant', color: '#d79b4f', featured: false },
    { id: 'cookie', category: 'sweets', name: 'كوكيز شوكولاتة', description: 'طري من الداخل ومقرمش الأطراف', price: 10, art: 'cookie', color: '#c48a4e', featured: false },
  ],
};
