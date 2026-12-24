import { PLAY_WORLD } from '../db/reference-data.ts';
import type { Deps } from '../deps.ts';

/** عالم اللاعبين الحقيقي. قرارات الإدارة عليه وحده، وعوالم العرض خارجها. */
export const playWorld = async (deps: Deps): Promise<string> =>
  (
    await deps.db
      .selectFrom('worlds')
      .select('id')
      .where('code', '=', PLAY_WORLD)
      .executeTakeFirstOrThrow()
  ).id;
