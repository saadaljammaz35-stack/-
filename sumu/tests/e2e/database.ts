import pg from 'pg';

/** يحرّك الزمن أو يقرأ جواباً مخفياً في قاعدة الاختبار المؤقتة. ما يلمس رصيداً ولا قيداً. */
export async function sql<T extends object>(
  text: string,
  values: readonly unknown[] = [],
): Promise<T[]> {
  const client = new pg.Client({ connectionString: process.env['E2E_DATABASE_URL']! });
  await client.connect();
  try {
    return (await client.query(text, [...values])).rows as T[];
  } finally {
    await client.end();
  }
}

export const characterId = async (username: string): Promise<string> =>
  (
    await sql<{ id: string }>(
      `select c.id from characters c join users u on u.id = c.user_id where u.login_name = $1`,
      [username],
    )
  )[0]!.id;

/** يطلب جولة إضافية من مهمة دورية بدل انتظار دقيقتها. العامل الحقيقي هو اللي ينفذها. */
export const hurry = (kind: string) =>
  sql(
    `insert into jobs (id, kind, dedupe_key, run_at, created_at)
     values (gen_random_uuid(), $1, 'e2e:' || gen_random_uuid(), now(), now())`,
    [kind],
  );
