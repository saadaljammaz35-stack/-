import * as Crypto from 'expo-crypto';
import { readJson, writeJson } from '../lib/storage.ts';

const key = (publicNo: string) => `sumu.cashier.${publicNo}`;

/** أعلى نتيجة في هذا الجهاز لهذا اللاعب. */
export async function bestOf(publicNo: string): Promise<number> {
  return (await readJson<number>(key(publicNo))) ?? 0;
}

/** يحفظ النتيجة لو كانت أعلى، ويقول هل هي رقم جديد. */
export async function keepBest(publicNo: string, score: number): Promise<boolean> {
  if (score <= (await bestOf(publicNo))) return false;
  await writeJson(key(publicNo), score);
  return true;
}

export const randomShare = (): number =>
  (Crypto.getRandomValues(new Uint32Array(1))[0] ?? 0) / 4_294_967_296;
