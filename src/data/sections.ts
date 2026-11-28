export type StoreSection = 'gifts' | 'frames' | 'vip' | 'ribbons';

export interface StoreSectionMeta {
  id: StoreSection;
  label: string;
  shortLabel: string;
  subtitle: string;
  emptyText: string;
}

export const STORE_SECTIONS: readonly StoreSectionMeta[] = [
  {
    id: 'gifts',
    label: 'الهدايا',
    shortLabel: 'الهدايا',
    subtitle: 'مجموعة الهدايا الرقمية المتحركة بدقة عالية وتشغيل فوري.',
    emptyText: 'لا توجد هدايا مضافة في هذا القسم بعد.',
  },
  {
    id: 'frames',
    label: 'الإطارات',
    shortLabel: 'الإطارات',
    subtitle: 'إطارات فاخرة ومصممة بعناية لإبراز الحسابات والملفات الشخصية.',
    emptyText: 'لا توجد إطارات منشورة في هذا القسم بعد.',
  },
  {
    id: 'vip',
    label: 'VIP',
    shortLabel: 'VIP',
    subtitle: 'تشكيلة حصرية من شارات ومؤثرات العضويات المميزة VIP.',
    emptyText: 'لا توجد عناصر في قسم VIP بعد.',
  },
  {
    id: 'ribbons',
    label: 'الشرائط',
    shortLabel: 'الشرائط',
    subtitle: 'شرائط دخول فخمة وتأثيرات مميزة للظهور داخل الغرف.',
    emptyText: 'لا توجد شرائط منشورة في هذا القسم بعد.',
  },
] as const;

export const STORE_SECTION_MAP: Record<StoreSection, StoreSectionMeta> = {
  gifts: STORE_SECTIONS[0],
  frames: STORE_SECTIONS[1],
  vip: STORE_SECTIONS[2],
  ribbons: STORE_SECTIONS[3],
};

export function normalizeSection(value: unknown): StoreSection {
  if (value === 'frames' || value === 'vip' || value === 'ribbons' || value === 'gifts') {
    return value;
  }
  return 'gifts';
}
