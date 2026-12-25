import { CONTRACT_STAMP, type MeDto } from '@sumu/contracts';
import { api, token, whenSessionEnds } from './api.ts';
import { dropCache, openCache } from './query.ts';
import { loadServer } from './server.ts';
import { forget, forgetSecret, readJson, readSecret, writeJson, writeSecret } from './storage.ts';
import { createStore } from './store.ts';

const TOKEN = 'sumu.session';
const ME = 'sumu.me';
/** بصمة العقود اللي انحفظ بها صاحب الجلسة. */
const STAMP = 'sumu.stamp';

const saveMe = (me: MeDto) => Promise.all([writeJson(ME, me), writeJson(STAMP, CONTRACT_STAMP)]);

export type SignedOutReason = 'none' | 'expired' | 'suspended' | 'deleted';

export type SessionState =
  | { readonly status: 'loading' }
  | { readonly status: 'out'; readonly reason: SignedOutReason }
  | {
      readonly status: 'in';
      /** null: عندنا رمز لكن ما وصلنا للخادم بعد لنعرف صاحبه. */
      readonly me: MeDto | null;
      /** يظهر مرة واحدة بعد التسجيل، ولا يُحفظ في الجهاز. */
      readonly recoveryCode: string | null;
    };

export const session = createStore<SessionState>({ status: 'loading' });

/** المرحلة التي تحدد مجموعة الشاشات المتاحة. */
export type Stage = 'loading' | 'out' | 'code' | 'connecting' | 'character' | 'play';

export function stageOf(state: SessionState): Stage {
  if (state.status !== 'in') return state.status;
  if (state.recoveryCode !== null) return 'code';
  if (state.me === null) return 'connecting';
  return state.me.character === null ? 'character' : 'play';
}

export async function restoreSession(): Promise<void> {
  await loadServer();
  const saved = await readSecret(TOKEN);
  if (saved === null) {
    session.set({ status: 'out', reason: 'none' });
    return;
  }
  token.set(saved);
  // بعد تحديث اللعبة ما نعرض بيانات بشكلها القديم: يبقى داخل، ونطلب بياناته من الخادم.
  const fresh = (await readJson<string>(STAMP)) === CONTRACT_STAMP;
  const me = fresh ? await readJson<MeDto>(ME) : null;
  if (me !== null) await openCache(me.user.id);
  session.set({ status: 'in', me, recoveryCode: null });
  // اللاعب يشوف آخر نسخة محفوظة على طول، والتحديث يوصل وراها.
  void refreshMe();
}

/** يحدّث صاحب الجلسة. انقطاع الشبكة لا يخرج اللاعب من حسابه. */
export async function refreshMe(): Promise<void> {
  try {
    await setMe(await api('me', {}));
  } catch {
    // انتهاء الجلسة وإيقاف الحساب يصلان عبر whenSessionEnds، والبقية انقطاع مؤقت.
  }
}

export async function setMe(me: MeDto): Promise<void> {
  await openCache(me.user.id);
  session.set((state) => (state.status === 'in' ? { ...state, me } : state));
  await saveMe(me);
}

export async function signedIn(result: {
  token: string;
  me: MeDto;
  recoveryCode?: string;
}): Promise<void> {
  await dropCache(result.me.user.id);
  await openCache(result.me.user.id);
  token.set(result.token);
  await Promise.all([writeSecret(TOKEN, result.token), saveMe(result.me)]);
  session.set({ status: 'in', me: result.me, recoveryCode: result.recoveryCode ?? null });
}

export function recoveryCodeSaved(): void {
  session.set((state) => (state.status === 'in' ? { ...state, recoveryCode: null } : state));
}

async function signedOut(reason: SignedOutReason): Promise<void> {
  const state = session.get();
  if (state.status === 'out') return;
  token.set(null);
  session.set({ status: 'out', reason });
  await Promise.all([forgetSecret(TOKEN), forget(ME, STAMP)]);
  if (state.status === 'in' && state.me !== null) await dropCache(state.me.user.id);
}

export async function signOut(): Promise<void> {
  // الخروج من الخادم أول، لكن انقطاع الشبكة ما يحبس اللاعب داخل جهازه.
  await api('logout', {}).catch(() => undefined);
  await signedOut('none');
}

export async function accountDeleted(): Promise<void> {
  await signedOut('deleted');
}

whenSessionEnds((reason) => void signedOut(reason));
