/**
 * محرك قوالب الأنشطة التجارية.
 * إضافة نشاط جديد = إضافة قالب هنا (أو صف في جدول business_types بنفس البنية) دون إعادة بناء النظام.
 * القالب يحدد الوحدات المفعلة، الحقول الظاهرة، المصطلحات، التصنيفات الافتراضية، وبيانات التجربة.
 */
export type BusinessGroup = 'FOOD' | 'RETAIL' | 'SERVICES';

export type ModuleKey =
  | 'kitchenDisplay'
  | 'tables'
  | 'reservations'
  | 'appointments'
  | 'serviceProviders'
  | 'sizes'
  | 'modifiers'
  | 'recipes'
  | 'weightSales'
  | 'barcode'
  | 'sizeColorVariants'
  | 'vehicleTypes'
  | 'garmentTracking'
  | 'expiryTracking'
  | 'carPickup'
  | 'pager'
  | 'kiosk'
  | 'menuScreens'
  | 'customerSubscriptions';

export interface DemoProduct {
  nameAr: string;
  nameEn: string;
  categoryAr: string;
  price: number; // هللات
  cost?: number; // هللات
  sizes?: { nameAr: string; nameEn: string; priceDelta: number }[];
  durationMinutes?: number;
}

export interface BusinessTypeTemplate {
  code: string;
  group: BusinessGroup;
  nameAr: string;
  nameEn: string;
  modules: ModuleKey[];
  terms: {
    itemAr: string;
    itemsAr: string;
    itemEn: string;
    itemsEn: string;
    orderAr: string;
  };
  /** حقول إضافية تظهر في المنتج/الخدمة */
  productFields: { key: string; labelAr: string; labelEn: string; options?: string[] }[];
  defaultCategoriesAr: string[];
  demoProducts: DemoProduct[];
}

const FOOD_BASE: ModuleKey[] = ['kitchenDisplay', 'modifiers', 'recipes', 'pager', 'carPickup', 'kiosk', 'menuScreens', 'customerSubscriptions'];
const RETAIL_BASE: ModuleKey[] = ['barcode', 'menuScreens', 'customerSubscriptions'];
const SERVICE_BASE: ModuleKey[] = ['appointments', 'serviceProviders', 'reservations', 'customerSubscriptions'];

const product = { itemAr: 'منتج', itemsAr: 'المنتجات', itemEn: 'Product', itemsEn: 'Products', orderAr: 'طلب' };
const service = { itemAr: 'خدمة', itemsAr: 'الخدمات', itemEn: 'Service', itemsEn: 'Services', orderAr: 'حجز' };
const dish = { itemAr: 'صنف', itemsAr: 'المنيو', itemEn: 'Item', itemsEn: 'Menu', orderAr: 'طلب' };

export const BUSINESS_TYPES: readonly BusinessTypeTemplate[] = [
  {
    code: 'CAFE',
    group: 'FOOD',
    nameAr: 'مقهى',
    nameEn: 'Café',
    modules: [...FOOD_BASE, 'sizes'],
    terms: dish,
    productFields: [
      { key: 'milk', labelAr: 'نوع الحليب', labelEn: 'Milk type', options: ['كامل الدسم', 'خالي الدسم', 'شوفان', 'لوز'] },
      { key: 'temperature', labelAr: 'الحرارة', labelEn: 'Temperature', options: ['حار', 'بارد'] },
    ],
    defaultCategoriesAr: ['قهوة ساخنة', 'قهوة باردة', 'مشروبات أخرى', 'مخبوزات', 'حلى'],
    demoProducts: [
      { nameAr: 'آيس لاتيه', nameEn: 'Iced Latte', categoryAr: 'قهوة باردة', price: 1800, cost: 520, sizes: [{ nameAr: 'وسط', nameEn: 'Medium', priceDelta: 0 }, { nameAr: 'كبير', nameEn: 'Large', priceDelta: 300 }] },
      { nameAr: 'لاتيه ساخن', nameEn: 'Hot Latte', categoryAr: 'قهوة ساخنة', price: 1700, cost: 500 },
      { nameAr: 'أمريكانو', nameEn: 'Americano', categoryAr: 'قهوة ساخنة', price: 1500, cost: 300 },
      { nameAr: 'موكا', nameEn: 'Mocha', categoryAr: 'قهوة ساخنة', price: 2200, cost: 650 },
      { nameAr: 'سبانيش لاتيه', nameEn: 'Spanish Latte', categoryAr: 'قهوة باردة', price: 2400, cost: 700 },
      { nameAr: 'ماتشا', nameEn: 'Matcha', categoryAr: 'مشروبات أخرى', price: 2600, cost: 800 },
      { nameAr: 'كابتشينو', nameEn: 'Cappuccino', categoryAr: 'قهوة ساخنة', price: 1500, cost: 420 },
      { nameAr: 'كرواسون', nameEn: 'Croissant', categoryAr: 'مخبوزات', price: 1400, cost: 450 },
      { nameAr: 'كوكيز', nameEn: 'Cookies', categoryAr: 'حلى', price: 900, cost: 250 },
      { nameAr: 'مافن شوكولاتة', nameEn: 'Chocolate Muffin', categoryAr: 'حلى', price: 1600, cost: 500 },
      { nameAr: 'كيك التمر', nameEn: 'Date Cake', categoryAr: 'حلى', price: 1800, cost: 550 },
    ],
  },
  {
    code: 'RESTAURANT',
    group: 'FOOD',
    nameAr: 'مطعم',
    nameEn: 'Restaurant',
    modules: [...FOOD_BASE, 'tables', 'reservations', 'sizes'],
    terms: dish,
    productFields: [{ key: 'spice', labelAr: 'درجة الحرارة (الحار)', labelEn: 'Spice level', options: ['عادي', 'حار', 'حار جدًا'] }],
    defaultCategoriesAr: ['المقبلات', 'الأطباق الرئيسية', 'الساندويتشات', 'المشروبات', 'الحلى'],
    demoProducts: [
      { nameAr: 'برجر لحم', nameEn: 'Beef Burger', categoryAr: 'الساندويتشات', price: 3200, cost: 1200 },
      { nameAr: 'شاورما دجاج', nameEn: 'Chicken Shawarma', categoryAr: 'الساندويتشات', price: 1400, cost: 500 },
      { nameAr: 'كبسة لحم', nameEn: 'Lamb Kabsa', categoryAr: 'الأطباق الرئيسية', price: 4500, cost: 1900 },
      { nameAr: 'سلطة سيزر', nameEn: 'Caesar Salad', categoryAr: 'المقبلات', price: 2200, cost: 700 },
      { nameAr: 'بطاطس', nameEn: 'Fries', categoryAr: 'المقبلات', price: 900, cost: 250 },
      { nameAr: 'مشروب غازي', nameEn: 'Soft drink', categoryAr: 'المشروبات', price: 500, cost: 150 },
    ],
  },
  {
    code: 'BAKERY',
    group: 'FOOD',
    nameAr: 'مخبز وحلويات',
    nameEn: 'Bakery & Sweets',
    modules: [...FOOD_BASE, 'weightSales', 'expiryTracking', 'barcode'],
    terms: product,
    productFields: [],
    defaultCategoriesAr: ['خبز', 'معجنات', 'كيك', 'حلويات بالوزن'],
    demoProducts: [
      { nameAr: 'خبز تميس', nameEn: 'Tamees bread', categoryAr: 'خبز', price: 300, cost: 80 },
      { nameAr: 'فطيرة جبن', nameEn: 'Cheese pie', categoryAr: 'معجنات', price: 600, cost: 200 },
      { nameAr: 'كيك عسل', nameEn: 'Honey cake', categoryAr: 'كيك', price: 2500, cost: 900 },
      { nameAr: 'بسبوسة (كيلو)', nameEn: 'Basbousa (kg)', categoryAr: 'حلويات بالوزن', price: 4500, cost: 1500 },
    ],
  },
  {
    code: 'JUICE',
    group: 'FOOD',
    nameAr: 'محل عصائر',
    nameEn: 'Juice bar',
    modules: [...FOOD_BASE, 'sizes'],
    terms: dish,
    productFields: [{ key: 'sugar', labelAr: 'السكر', labelEn: 'Sugar', options: ['بدون', 'قليل', 'عادي'] }],
    defaultCategoriesAr: ['عصائر طازجة', 'كوكتيلات', 'سموذي'],
    demoProducts: [
      { nameAr: 'عصير برتقال', nameEn: 'Orange juice', categoryAr: 'عصائر طازجة', price: 1200, cost: 400 },
      { nameAr: 'كوكتيل فواكه', nameEn: 'Fruit cocktail', categoryAr: 'كوكتيلات', price: 1600, cost: 550 },
    ],
  },
  {
    code: 'GROCERY',
    group: 'RETAIL',
    nameAr: 'بقالة وتموينات',
    nameEn: 'Grocery',
    modules: [...RETAIL_BASE, 'weightSales', 'expiryTracking'],
    terms: product,
    productFields: [],
    defaultCategoriesAr: ['مواد غذائية', 'ألبان', 'مشروبات', 'منظفات', 'خضار وفواكه'],
    demoProducts: [
      { nameAr: 'حليب طازج ١ لتر', nameEn: 'Fresh milk 1L', categoryAr: 'ألبان', price: 650, cost: 520 },
      { nameAr: 'أرز بسمتي ٥ كجم', nameEn: 'Basmati rice 5kg', categoryAr: 'مواد غذائية', price: 4200, cost: 3500 },
      { nameAr: 'ماء ٣٣٠ مل (كرتون)', nameEn: 'Water 330ml (case)', categoryAr: 'مشروبات', price: 1300, cost: 1000 },
      { nameAr: 'طماطم (كيلو)', nameEn: 'Tomatoes (kg)', categoryAr: 'خضار وفواكه', price: 450, cost: 300 },
    ],
  },
  {
    code: 'FASHION',
    group: 'RETAIL',
    nameAr: 'ملابس وعبايات وأحذية',
    nameEn: 'Fashion & Abayas',
    modules: [...RETAIL_BASE, 'sizeColorVariants'],
    terms: product,
    productFields: [
      { key: 'size', labelAr: 'المقاس', labelEn: 'Size', options: ['S', 'M', 'L', 'XL', '52', '54', '56', '58'] },
      { key: 'color', labelAr: 'اللون', labelEn: 'Color' },
    ],
    defaultCategoriesAr: ['عبايات', 'فساتين', 'أحذية', 'إكسسوارات'],
    demoProducts: [
      { nameAr: 'عباية كريب سوداء', nameEn: 'Black crepe abaya', categoryAr: 'عبايات', price: 34900, cost: 15000 },
      { nameAr: 'حذاء رياضي', nameEn: 'Sneakers', categoryAr: 'أحذية', price: 29900, cost: 16000 },
      { nameAr: 'شنطة يد', nameEn: 'Handbag', categoryAr: 'إكسسوارات', price: 19900, cost: 9000 },
    ],
  },
  {
    code: 'PERFUME',
    group: 'RETAIL',
    nameAr: 'عطور وبخور',
    nameEn: 'Perfumes & Oud',
    modules: [...RETAIL_BASE, 'sizeColorVariants'],
    terms: product,
    productFields: [{ key: 'volume', labelAr: 'الحجم', labelEn: 'Volume', options: ['٥٠ مل', '١٠٠ مل', 'تولة'] }],
    defaultCategoriesAr: ['عطور', 'دهن عود', 'بخور', 'مباخر'],
    demoProducts: [
      { nameAr: 'دهن عود كمبودي (تولة)', nameEn: 'Cambodian oud oil (tola)', categoryAr: 'دهن عود', price: 45000, cost: 25000 },
      { nameAr: 'عطر مسك ١٠٠ مل', nameEn: 'Musk perfume 100ml', categoryAr: 'عطور', price: 18000, cost: 7000 },
    ],
  },
  {
    code: 'ELECTRONICS',
    group: 'RETAIL',
    nameAr: 'إلكترونيات وجوالات',
    nameEn: 'Electronics & Phones',
    modules: [...RETAIL_BASE, 'sizeColorVariants'],
    terms: product,
    productFields: [{ key: 'serial', labelAr: 'الرقم التسلسلي', labelEn: 'Serial number' }],
    defaultCategoriesAr: ['جوالات', 'إكسسوارات', 'سماعات', 'شواحن'],
    demoProducts: [
      { nameAr: 'شاحن سريع ٢٠ واط', nameEn: '20W fast charger', categoryAr: 'شواحن', price: 7900, cost: 3500 },
      { nameAr: 'سماعة لاسلكية', nameEn: 'Wireless earbuds', categoryAr: 'سماعات', price: 19900, cost: 9000 },
    ],
  },
  {
    code: 'RETAIL',
    group: 'RETAIL',
    nameAr: 'متجر تجزئة عام',
    nameEn: 'General retail',
    modules: [...RETAIL_BASE, 'sizeColorVariants', 'weightSales'],
    terms: product,
    productFields: [],
    defaultCategoriesAr: ['عام'],
    demoProducts: [
      { nameAr: 'دفتر ملاحظات', nameEn: 'Notebook', categoryAr: 'عام', price: 1200, cost: 500 },
      { nameAr: 'تمر سكري (كيلو)', nameEn: 'Sukkari dates (kg)', categoryAr: 'عام', price: 3500, cost: 2000 },
      { nameAr: 'باقة ورد', nameEn: 'Flower bouquet', categoryAr: 'عام', price: 15000, cost: 6000 },
    ],
  },
  {
    code: 'SALON',
    group: 'SERVICES',
    nameAr: 'صالون تجميل',
    nameEn: 'Beauty salon',
    modules: [...SERVICE_BASE],
    terms: service,
    productFields: [{ key: 'durationMinutes', labelAr: 'مدة الخدمة (دقيقة)', labelEn: 'Duration (min)' }],
    defaultCategoriesAr: ['الشعر', 'الأظافر', 'البشرة', 'المكياج'],
    demoProducts: [
      { nameAr: 'قص شعر', nameEn: 'Haircut', categoryAr: 'الشعر', price: 8000, durationMinutes: 45 },
      { nameAr: 'صبغة شعر', nameEn: 'Hair color', categoryAr: 'الشعر', price: 25000, durationMinutes: 120 },
      { nameAr: 'منكير وبدكير', nameEn: 'Mani & pedi', categoryAr: 'الأظافر', price: 15000, durationMinutes: 75 },
      { nameAr: 'تنظيف بشرة', nameEn: 'Facial', categoryAr: 'البشرة', price: 20000, durationMinutes: 60 },
    ],
  },
  {
    code: 'BARBER',
    group: 'SERVICES',
    nameAr: 'محل حلاقة',
    nameEn: 'Barbershop',
    modules: [...SERVICE_BASE],
    terms: service,
    productFields: [{ key: 'durationMinutes', labelAr: 'مدة الخدمة (دقيقة)', labelEn: 'Duration (min)' }],
    defaultCategoriesAr: ['حلاقة', 'لحية', 'عناية'],
    demoProducts: [
      { nameAr: 'حلاقة شعر', nameEn: 'Haircut', categoryAr: 'حلاقة', price: 4000, durationMinutes: 30 },
      { nameAr: 'تحديد لحية', nameEn: 'Beard trim', categoryAr: 'لحية', price: 2500, durationMinutes: 20 },
    ],
  },
  {
    code: 'CAR_WASH',
    group: 'SERVICES',
    nameAr: 'مغسلة سيارات',
    nameEn: 'Car wash',
    modules: ['vehicleTypes', 'appointments', 'customerSubscriptions', 'pager'],
    terms: service,
    productFields: [{ key: 'vehicleType', labelAr: 'نوع المركبة', labelEn: 'Vehicle type', options: ['صغيرة', 'متوسطة', 'كبيرة/جيب'] }],
    defaultCategoriesAr: ['غسيل خارجي', 'غسيل داخلي وخارجي', 'تلميع', 'باقات'],
    demoProducts: [
      { nameAr: 'غسيل خارجي', nameEn: 'Exterior wash', categoryAr: 'غسيل خارجي', price: 2500, sizes: [{ nameAr: 'صغيرة', nameEn: 'Small', priceDelta: 0 }, { nameAr: 'كبيرة/جيب', nameEn: 'SUV', priceDelta: 1000 }] },
      { nameAr: 'غسيل شامل', nameEn: 'Full wash', categoryAr: 'غسيل داخلي وخارجي', price: 5000 },
      { nameAr: 'تلميع', nameEn: 'Polish', categoryAr: 'تلميع', price: 15000 },
    ],
  },
  {
    code: 'LAUNDRY',
    group: 'SERVICES',
    nameAr: 'مغسلة ملابس',
    nameEn: 'Laundry',
    modules: ['garmentTracking', 'pager', 'customerSubscriptions'],
    terms: { itemAr: 'قطعة', itemsAr: 'القطع والخدمات', itemEn: 'Item', itemsEn: 'Items', orderAr: 'طلب' },
    productFields: [{ key: 'garment', labelAr: 'نوع القطعة', labelEn: 'Garment', options: ['ثوب', 'شماغ', 'بشت', 'قميص', 'بنطلون'] }],
    defaultCategoriesAr: ['غسيل وكوي', 'كوي فقط', 'تنظيف جاف'],
    demoProducts: [
      { nameAr: 'ثوب — غسيل وكوي', nameEn: 'Thobe — wash & iron', categoryAr: 'غسيل وكوي', price: 800 },
      { nameAr: 'شماغ — كوي', nameEn: 'Shemagh — iron', categoryAr: 'كوي فقط', price: 500 },
      { nameAr: 'بشت — تنظيف جاف', nameEn: 'Bisht — dry clean', categoryAr: 'تنظيف جاف', price: 4500 },
    ],
  },
  {
    code: 'MAINTENANCE',
    group: 'SERVICES',
    nameAr: 'مركز صيانة',
    nameEn: 'Repair center',
    modules: ['appointments', 'barcode'],
    terms: service,
    productFields: [{ key: 'device', labelAr: 'الجهاز', labelEn: 'Device' }],
    defaultCategoriesAr: ['صيانة جوالات', 'قطع غيار'],
    demoProducts: [
      { nameAr: 'تغيير شاشة', nameEn: 'Screen replacement', categoryAr: 'صيانة جوالات', price: 30000 },
      { nameAr: 'تغيير بطارية', nameEn: 'Battery replacement', categoryAr: 'صيانة جوالات', price: 15000 },
    ],
  },
  {
    code: 'GYM',
    group: 'SERVICES',
    nameAr: 'نادي رياضي ومراكز تدريب',
    nameEn: 'Gym & training',
    modules: ['appointments', 'reservations', 'customerSubscriptions', 'serviceProviders'],
    terms: service,
    productFields: [{ key: 'durationMinutes', labelAr: 'مدة الحصة (دقيقة)', labelEn: 'Session (min)' }],
    defaultCategoriesAr: ['اشتراكات', 'حصص تدريب'],
    demoProducts: [
      { nameAr: 'اشتراك شهري', nameEn: 'Monthly membership', categoryAr: 'اشتراكات', price: 25000 },
      { nameAr: 'حصة تدريب خاص', nameEn: 'Personal training', categoryAr: 'حصص تدريب', price: 15000, durationMinutes: 60 },
    ],
  },
];

export function businessType(code: string): BusinessTypeTemplate {
  const t = BUSINESS_TYPES.find((b) => b.code === code);
  if (!t) throw new Error(`Unknown business type: ${code}`);
  return t;
}

export function hasModule(code: string, module: ModuleKey): boolean {
  return businessType(code).modules.includes(module);
}
