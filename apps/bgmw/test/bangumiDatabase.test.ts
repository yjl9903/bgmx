import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BgmFetchError } from 'bgmc';

vi.mock('../src/bangumi/client', () => ({
  client: {
    subject: vi.fn(),
    subjectPersons: vi.fn(),
    subjectCharacters: vi.fn(),
    subjectRelated: vi.fn()
  }
}));

vi.mock('../src/subject/database', () => ({
  fetchSubjectDetailById: vi.fn(),
  fetchSubjectRevisions: vi.fn(),
  updateSubject: vi.fn()
}));

import { client } from '../src/bangumi/client';
import { fetchAndUpdateBangumiSubject, updateDatabaseBangumi } from '../src/bangumi/database';
import { fetchSubjectDetailById, fetchSubjectRevisions, updateSubject } from '../src/subject';
import { subjectRoute } from '../src/routes/subject';

describe('GET /subject/:id refresh failures', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it.each([
    { id: 1, type: 1 },
    { id: 414737, type: 4 }
  ])('returns 404 for non-anime subject $id without fetching details', async (subject) => {
    vi.mocked(client.subject).mockResolvedValueOnce(subject as any);

    const resp = await subjectRoute.request(`/subject/${subject.id}`);

    expect(resp.status).toBe(404);
    expect(await resp.json()).toEqual({ ok: false, error: 'Subject is not anime' });
    expect(client.subjectPersons).not.toHaveBeenCalled();
    expect(client.subjectCharacters).not.toHaveBeenCalled();
    expect(client.subjectRelated).not.toHaveBeenCalled();
  });

  it('returns 404 for a missing Bangumi subject', async () => {
    vi.mocked(client.subject).mockRejectedValueOnce(
      new BgmFetchError(new Response(null, { status: 404 }))
    );

    const resp = await subjectRoute.request('/subject/999999');

    expect(resp.status).toBe(404);
    expect(await resp.json()).toEqual({ ok: false, error: 'Subject not found' });
    expect(resp.headers.get('Cache-Control')).toBeNull();
  });

  it('returns 404 when an awaited refresh finds the subject was removed', async () => {
    vi.mocked(fetchSubjectDetailById).mockResolvedValueOnce({
      bangumi_updated_at: new Date(0)
    } as any);
    vi.mocked(client.subject).mockRejectedValueOnce(
      new BgmFetchError(new Response(null, { status: 404 }))
    );

    const resp = await subjectRoute.request('/subject/999999?refresh=wait');

    expect(resp.status).toBe(404);
    expect(await resp.json()).toEqual({ ok: false, error: 'Subject not found' });
    expect(resp.headers.get('Cache-Control')).toBe('no-store');
  });

  it('returns 502 for a Bangumi server error', async () => {
    vi.mocked(client.subject).mockRejectedValueOnce(
      new BgmFetchError(new Response(null, { status: 503 }))
    );

    const resp = await subjectRoute.request('/subject/2');

    expect(resp.status).toBe(502);
    expect(await resp.json()).toEqual({ ok: false, error: 'Failed to refresh subject' });
  });

  it('returns 502 when only the persons endpoint returns 404', async () => {
    vi.mocked(client.subject).mockResolvedValueOnce({ id: 2, type: 2 } as any);
    vi.mocked(client.subjectPersons).mockRejectedValueOnce(
      new BgmFetchError(new Response(null, { status: 404 }))
    );

    const resp = await subjectRoute.request('/subject/2');

    expect(resp.status).toBe(502);
    expect(await resp.json()).toEqual({ ok: false, error: 'Failed to refresh subject' });
  });
});

describe('bangumi database updates', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('does not update database when the subject cannot be fetched', async () => {
    vi.mocked(client.subject).mockRejectedValueOnce(new Error('not found'));
    const ctx = { get: vi.fn() };

    const resp = await fetchAndUpdateBangumiSubject(ctx as any, 1);

    expect(resp.ok).toBe(false);
    expect(client.subjectPersons).not.toHaveBeenCalled();
    expect(ctx.get).not.toHaveBeenCalled();
  });

  it('rejects non-anime subjects before writing to the database', async () => {
    vi.mocked(client.subject).mockResolvedValueOnce({ id: 1, type: 1 } as any);
    const ctx = { get: vi.fn() };

    const resp = await fetchAndUpdateBangumiSubject(ctx as any, 1);

    expect(resp).toEqual({ ok: false, error: 'Bangumi subject is not anime' });
    expect(ctx.get).not.toHaveBeenCalled();
  });

  it('does not insert non-anime payloads', async () => {
    const ctx = { get: vi.fn() };

    const resp = await updateDatabaseBangumi(ctx as any, 1, {
      data: { id: 1, type: 1 } as any,
      persons: [],
      characters: [],
      subjects: []
    });

    expect(resp).toEqual({ ok: false, error: 'Bangumi subject is not anime' });
    expect(ctx.get).not.toHaveBeenCalled();
  });

  it('upserts direct anime relations without recursively following cycles', async () => {
    vi.mocked(client.subject).mockImplementation(async (id) => ({ id, type: 2 }) as any);
    vi.mocked(client.subjectPersons).mockResolvedValue([]);
    vi.mocked(client.subjectCharacters).mockResolvedValue([]);
    vi.mocked(client.subjectRelated).mockImplementation(async (id) => {
      if (id === 1) {
        return [
          { id: 1, type: 2, relation: '自身' },
          { id: 2, type: 2, relation: '续集' },
          { id: 2, type: 2, relation: '续集' },
          { id: 3, type: 1, relation: '书籍' }
        ] as any;
      }

      return [{ id: 1, type: 2, relation: '前传' }] as any;
    });
    vi.mocked(fetchSubjectRevisions).mockResolvedValue([]);
    vi.mocked(updateSubject).mockResolvedValue({ ok: true } as any);

    const database = {
      insert: vi.fn(() => ({
        values: vi.fn((row: { id: number }) => ({
          onConflictDoUpdate: vi.fn(() => ({
            returning: vi.fn(async () => [{ id: row.id }])
          }))
        }))
      }))
    };
    const ctx = { get: vi.fn(() => database) };

    const resp = await fetchAndUpdateBangumiSubject(ctx as any, 1);

    expect(resp.ok).toBe(true);
    expect(client.subject).toHaveBeenCalledTimes(2);
    expect(client.subject).toHaveBeenNthCalledWith(1, 1);
    expect(client.subject).toHaveBeenNthCalledWith(2, 2);
    expect(updateSubject).toHaveBeenCalledTimes(2);
  });
});
