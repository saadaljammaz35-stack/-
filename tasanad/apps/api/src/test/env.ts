// يُستورد أولًا في كل ملف اختبار: يضبط بيئة الاختبار قبل تحميل الإعدادات.
process.env.NODE_ENV = 'test';
process.env.DEV_OUTBOX_ENABLED = 'true';
export {};
