/**
 * وصف مختصر لجهاز الجلسة من ترويسة المتصفح (User-Agent) لصفحة «حسابي».
 * للعرض فقط: الترويسة يرسلها المتصفح نفسه ويقدر يغيّرها، فما تُستخدم لأي قرار أمني.
 */
export interface DeviceInfo {
  browser: string | null;
  os: string | null;
}

// الترتيب مهم: Edge وOpera وSamsung فيها «Chrome/»، وكروم فيه «Safari/»، وأندرويد فيه «Linux»، والآيفون فيه «Mac OS X».
const BROWSERS: [RegExp, string][] = [
  [/Edg(?:e|A|iOS)?\//, 'Edge'],
  [/OPR\/|Opera/, 'Opera'],
  [/SamsungBrowser\//, 'Samsung Internet'],
  [/Firefox\/|FxiOS\//, 'Firefox'],
  [/CriOS\/|HeadlessChrome\/|Chrome\/|Chromium\//, 'Chrome'],
  [/Version\/[\d.]+.*Safari\//, 'Safari'],
];

const SYSTEMS: [RegExp, string][] = [
  [/iPhone|iPad|iPod/, 'iOS'],
  [/Android/, 'Android'],
  [/Windows NT/, 'Windows'],
  [/CrOS/, 'ChromeOS'],
  [/Mac OS X|Macintosh/, 'macOS'],
  [/Linux/, 'Linux'],
];

export function describeUserAgent(ua: string | null | undefined): DeviceInfo {
  if (!ua) return { browser: null, os: null };
  return {
    browser: BROWSERS.find(([re]) => re.test(ua))?.[1] ?? null,
    os: SYSTEMS.find(([re]) => re.test(ua))?.[1] ?? null,
  };
}
