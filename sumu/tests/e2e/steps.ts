import { layoutProblems } from './layout.ts';
import { type Phone, url } from './phone.ts';

const WIDTHS = [320, 414, 768] as const;

/** يفحص الشاشة الحالية على أصغر مقاس والمعتمد والجهاز اللوحي، ويرجع للمعتمد. */
export async function inspect(phone: Phone, screen: string, names: readonly string[] = []) {
  const found: string[] = [];
  for (const width of WIDTHS) {
    await phone.page.setViewportSize({ width, height: width === 320 ? 568 : 896 });
    await phone.page.waitForTimeout(200);
    const problems = await layoutProblems(phone.page, { mayShorten: names });
    found.push(...problems.map((problem) => `${screen} ${width}: ${problem}`));
  }
  await phone.page.setViewportSize({ width: 414, height: 896 });
  return found;
}

/** يختار تبويب أو خيار باسمه الظاهر. */
export const segment = (phone: Phone, name: string | RegExp) =>
  phone.page
    .getByRole('radio', { name, exact: typeof name === 'string' })
    .filter({ visible: true })
    .last()
    .click();

export const visit = async (phone: Phone, path: string, testId: string) => {
  await phone.page.goto(`${url()}${path}`);
  await phone.see(testId);
};
