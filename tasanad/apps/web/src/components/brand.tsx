'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useI18n } from '@/i18n';
import { cx } from './ui';

/**
 * الشعار الرسمي كما هو دون تعديل. في الوضع الليلي يوضع على لوح فاتح بدل تغيير ألوانه.
 */
export function Logo({ href = '/', height = 36, className }: { href?: string | null; height?: number; className?: string }) {
  const { t } = useI18n();
  const width = Math.round((height * 976) / 410);
  const img = (
    <span className={cx('inline-flex items-center rounded-lg dark:bg-cream dark:px-2 dark:py-1', className)}>
      <Image src="/brand/tasanad-logo.png" alt={t('تسنّد', 'TASANAD')} width={width} height={height} priority />
    </span>
  );
  return href ? (
    <Link href={href} aria-label={t('تسنّد — الرئيسية', 'TASANAD — home')} className="inline-flex">
      {img}
    </Link>
  ) : (
    img
  );
}
