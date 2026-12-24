import "server-only";
import { trials } from "@/domain/trial";
import type { Db } from "./db";
export async function loadTrials(sql: Db, now: Date) {
  const [configs, [opened]] = await Promise.all([
    sql<{ id: string; created_at: Date }[]>`select id, created_at from desk.configs where created_at <= ${now} order by id`,
    sql<{ value: string[] }[]>`select value from desk.settings where key = 'opened_tests'`,
  ]);
  return trials(configs, now, new Set((opened?.value ?? []).map(String)));
}
