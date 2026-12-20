import { describe, expect, it, vi } from 'vitest';

import { connectDatabase } from '../src/database';
import type { Context } from '../src/env';
import { fetchSubjectDetailsByIds } from '../src/subject/database';

describe('fetchSubjectDetailsByIds', () => {
  it.each([
    { count: 1, useJson: false },
    { count: 100, useJson: false },
    { count: 101, useJson: true },
    { count: 188, useJson: true }
  ])('binds $count related IDs (useJson: $useJson)', async ({ count, useJson }) => {
    const ids = Array.from({ length: count }, (_, i) => i + 1);
    const bind = vi.fn(() => ({ raw: async () => [] }));
    const d1 = { prepare: () => ({ bind }) } as unknown as D1Database;
    const database = await connectDatabase(d1);
    const ctx = { get: () => database } as unknown as Context;

    await fetchSubjectDetailsByIds(ctx, ids);

    const params = useJson ? [JSON.stringify(ids)] : ids;
    expect(bind).toHaveBeenCalledExactlyOnceWith(...params);
  });
});
