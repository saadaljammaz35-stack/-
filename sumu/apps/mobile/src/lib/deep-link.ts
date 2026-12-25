import * as Linking from 'expo-linking';
import { session, stageOf } from './session.ts';

/** الوجهات التي يصح فتحها من رابط. البقية تفتح الرئيسية. */
const ALLOWED =
  /^\/(bank(\/(accounts|transactions(\/[\w-]+)?))?|transfers\/[\w-]+|transfer\/(history|schedules|requests|request\/[\w-]+)|tasks(\/[\w-]+)?|inbox|profile|settings(\/devices)?)$/;

let target: string | null = null;

function pathOf(url: string): string {
  const { hostname, path, scheme } = Linking.parse(url);
  // في sumu://bank/accounts يعتبر المحلل «bank» اسم مضيف، وهو أول جزء من المسار.
  const parts = scheme === 'sumu' ? [hostname, path] : [path];
  return `/${parts.filter(Boolean).join('/')}`.replace(/\/{2,}/g, '/').replace(/(.)\/$/, '$1');
}

/**
 * رابط وصل واللاعب خارج حسابه: نحفظ وجهته ونرجعه لها بعد الدخول (القسم 29).
 * من هو داخل حسابه يفتح له الموجّه الرابط مباشرة، فلا نحفظ شيئاً.
 */
export function rememberLink(url: string | null): void {
  if (url === null || stageOf(session.get()) === 'play') return;
  const path = pathOf(url);
  if (ALLOWED.test(path)) target = path;
}

export function takeLink(): string | null {
  const path = target;
  target = null;
  return path;
}
