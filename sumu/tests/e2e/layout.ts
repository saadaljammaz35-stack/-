import type { Page } from '@playwright/test';

export interface LayoutOptions {
  /** نصوص يكتبها اللاعب، يجوز اختصارها بثلاث نقاط. */
  readonly mayShorten?: readonly string[];
}

/**
 * فحص الشاشة الظاهرة كما يراها اللاعب: لا تمرير أفقي، ولا نص خارج الشاشة أو مقطوع،
 * ولا نص فوق نص، ولا زر أصغر من 44 نقطة (القسم 36).
 */
export function layoutProblems(page: Page, { mayShorten = [] }: LayoutOptions = {}) {
  return page.evaluate((names) => {
    const problems: string[] = [];
    const width = document.documentElement.clientWidth;
    const height = document.documentElement.clientHeight;
    if ((document.scrollingElement?.scrollWidth ?? 0) > width + 1)
      problems.push('تمرير أفقي للصفحة');

    const short = (text: string) => text.replace(/\s+/g, ' ').trim().slice(0, 40);
    const scrolls = (element: Element | null, axis: 'X' | 'Y') => {
      for (let node = element; node !== null; node = node.parentElement) {
        const style = getComputedStyle(node);
        const mode = axis === 'X' ? style.overflowX : style.overflowY;
        const extra =
          axis === 'X'
            ? node.scrollWidth - node.clientWidth
            : node.scrollHeight - node.clientHeight;
        if ((mode === 'auto' || mode === 'scroll') && extra > 1) return node;
      }
      return null;
    };
    /** العنصر الأعلى عند نقطة منه. ما تحت شاشة أخرى أو نافذة لا يعتبر ظاهراً. */
    const onTop = (element: Element, box: DOMRect) => {
      const x = Math.min(width - 1, Math.max(0, box.left + box.width / 2));
      const y = box.top + box.height / 2;
      if (y < 0 || y >= height) return false;
      const top = document.elementFromPoint(x, y);
      return top !== null && (element.contains(top) || top.contains(element));
    };

    const texts: { element: Element; text: string; box: DOMRect }[] = [];
    for (const element of document.querySelectorAll('body *')) {
      const own = [...element.childNodes].filter(
        (node) => node.nodeType === Node.TEXT_NODE && (node.textContent ?? '').trim() !== '',
      );
      if (own.length === 0) continue;
      const range = document.createRange();
      range.selectNodeContents(element);
      const box = range.getBoundingClientRect();
      if (box.width === 0 || !onTop(element, box)) continue;
      const text = short(element.textContent ?? '');
      const style = getComputedStyle(element);
      if (box.left < -1 || box.right > width + 1) {
        const allowed = names.some((name) => text.includes(name.slice(0, 12)));
        if (!allowed && scrolls(element, 'X') === null) problems.push(`نص خارج الشاشة: ${text}`);
      }
      const clipped =
        style.overflow !== 'visible' &&
        (element.scrollWidth > element.clientWidth + 1 ||
          element.scrollHeight > element.clientHeight + 3);
      if (clipped && !names.some((name) => text.includes(name.slice(0, 12))))
        problems.push(`نص مقطوع: ${text}`);
      for (const node of own) {
        for (const { 0: word, index } of (node.textContent ?? '').matchAll(/\S+/g)) {
          range.setStart(node, index);
          range.setEnd(node, index + word.length);
          // سطر جديد يعني فرق ارتفاع سطر كامل. كسور البكسل بين أجزاء الكلمة مو انقسام.
          const tops = [...range.getClientRects()].map((rect) => rect.top);
          if (Math.max(...tops) - Math.min(...tops) > 8 && !/[-/]/.test(word))
            problems.push(`كلمة مقسومة على سطرين: ${word} في «${text}»`);
        }
      }
      const visible = element.getBoundingClientRect();
      texts.push({ element, text, box: clipped ? visible : box });
    }
    for (let i = 0; i < texts.length; i += 1) {
      for (let j = i + 1; j < texts.length; j += 1) {
        const [a, b] = [texts[i]!, texts[j]!];
        if (a.element.contains(b.element) || b.element.contains(a.element)) continue;
        const across = Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left);
        const down = Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top);
        const line = Math.min(a.box.height, b.box.height);
        if (across > 3 && down > line * 0.45) problems.push(`نص فوق نص: ${a.text} / ${b.text}`);
      }
    }

    const controls =
      '[role=button],[role=radio],[role=tab],[role=switch],[role=checkbox],[role=link],a[href],button,input';
    for (const element of document.querySelectorAll(controls)) {
      const box = element.getBoundingClientRect();
      if (box.width === 0 || !onTop(element, box)) continue;
      const name = short(element.getAttribute('aria-label') ?? element.textContent ?? '');
      if (name === '') problems.push(`زر بلا اسم مقروء: ${element.getAttribute('data-testid')}`);
      // عناصر داخل النص، مثل وسم في منشور، تأخذ ارتفاع السطر.
      if (getComputedStyle(element).display === 'inline') continue;
      if (Math.round(box.height) < 44 || Math.round(box.width) < 40)
        problems.push(
          `زر صغير ${Math.round(box.width)}×${Math.round(box.height)}: ${
            element.getAttribute('data-testid') ?? name
          }`,
        );
    }
    return [...new Set(problems)];
  }, mayShorten);
}

/** إعداد «حجم الخط» في المتصفح نفسه، قبل فتح التطبيق. القيمة العادية 16. */
export async function browserFontScale(page: Page, factor: number): Promise<void> {
  const session = await page.context().newCDPSession(page);
  await session.send('Page.setFontSizes', {
    fontSizes: { standard: Math.round(16 * factor), fixed: Math.round(13 * factor) },
  });
}
