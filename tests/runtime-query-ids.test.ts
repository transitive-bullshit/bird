import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRuntimeQueryIdStore } from '../src/lib/runtime-query-ids.js';

describe('runtime-query-ids', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.BIRD_QUERY_IDS_CACHE;
  });

  it('refreshes IDs by scanning discovered bundles and persists cache', async () => {
    const cacheDir = path.join(os.tmpdir(), `bird-test-${randomUUID()}`);
    await mkdir(cacheDir, { recursive: true });
    const cachePath = path.join(cacheDir, 'query-ids.json');

    const html = `
      <html>
        <script src="https://abs.twimg.com/responsive-web/client-web/main.test.js"></script>
      </html>
    `;
    const js = [
      `e.exports={queryId:"AAA",operationName:"CreateTweet"}`,
      `e.exports={queryId:"BBB",operationName:"CreateRetweet"}`,
      `e.exports={queryId:"CCC",operationName:"FavoriteTweet"}`,
      `e.exports={queryId:"DDD",operationName:"TweetDetail"}`,
      `e.exports={queryId:"EEE",operationName:"SearchTimeline"}`,
      `e.exports={queryId:"FFF",operationName:"UserArticlesTweets"}`,
    ].join('\n');

    const fetchMock = vi.fn(async (url: string | URL) => {
      const asString = String(url);
      if (asString.startsWith('https://pro.x.com/')) {
        return new Response(html, { status: 200 });
      }
      if (asString.startsWith('https://abs.twimg.com/')) {
        return new Response(js, { status: 200 });
      }
      return new Response('not found', { status: 404 });
    });

    vi.stubGlobal('fetch', fetchMock);

    const store = createRuntimeQueryIdStore({
      cachePath,
      ttlMs: 1000,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    const info = await store.refresh(
      ['CreateTweet', 'CreateRetweet', 'FavoriteTweet', 'TweetDetail', 'SearchTimeline', 'UserArticlesTweets'],
      { force: true },
    );

    expect(info?.snapshot.ids.CreateTweet).toBe('AAA');
    expect(info?.snapshot.ids.TweetDetail).toBe('DDD');
    expect(info?.cachePath).toBe(cachePath);

    const raw = await readFile(cachePath, 'utf8');
    const parsed = JSON.parse(raw) as { ids?: Record<string, string> };
    expect(parsed.ids?.SearchTimeline).toBe('EEE');
  });

  it('uses env cache path override and returns fresh snapshot without refreshing', async () => {
    const cacheDir = path.join(os.tmpdir(), `bird-test-${randomUUID()}`);
    await mkdir(cacheDir, { recursive: true });
    const cachePath = path.join(cacheDir, 'query-ids-cache.json');
    process.env.BIRD_QUERY_IDS_CACHE = cachePath;

    const snapshot = {
      fetchedAt: new Date().toISOString(),
      ttlMs: 60_000,
      ids: { CreateTweet: 'AAA' },
      discovery: { pages: ['https://x.com/'], bundles: ['main.js'] },
    };
    await writeFile(cachePath, JSON.stringify(snapshot), 'utf8');

    const fetchMock = vi.fn();
    const store = createRuntimeQueryIdStore({ fetchImpl: fetchMock as unknown as typeof fetch });
    const info = await store.refresh(['CreateTweet']);

    expect(store.cachePath).toBe(cachePath);
    expect(info?.snapshot.ids.CreateTweet).toBe('AAA');
    expect(fetchMock).not.toHaveBeenCalled();

    store.clearMemory();
  });

  it('returns current snapshot when refresh finds no matching operations', async () => {
    const cacheDir = path.join(os.tmpdir(), `bird-test-${randomUUID()}`);
    await mkdir(cacheDir, { recursive: true });
    const cachePath = path.join(cacheDir, 'query-ids.json');

    const snapshot = {
      fetchedAt: new Date(0).toISOString(),
      ttlMs: 1,
      ids: { CreateTweet: 'AAA' },
      discovery: { pages: ['https://x.com/'], bundles: ['main.test.js'] },
    };
    await writeFile(cachePath, JSON.stringify(snapshot), 'utf8');

    const html = `<script src="https://abs.twimg.com/responsive-web/client-web/main.test.js"></script>`;
    const js = 'console.log("no ops here")';

    const fetchMock = vi.fn(async (url: string | URL) => {
      const asString = String(url);
      if (asString.startsWith('https://pro.x.com/')) {
        return new Response(html, { status: 200 });
      }
      if (asString.startsWith('https://abs.twimg.com/')) {
        return new Response(js, { status: 200 });
      }
      return new Response('not found', { status: 404 });
    });

    const store = createRuntimeQueryIdStore({
      cachePath,
      ttlMs: 1,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const info = await store.refresh(['CreateTweet']);
    expect(info?.snapshot.ids.CreateTweet).toBe('AAA');
  });

  it('throws when no bundles can be discovered', async () => {
    const cacheDir = path.join(os.tmpdir(), `bird-test-${randomUUID()}`);
    await mkdir(cacheDir, { recursive: true });
    const cachePath = path.join(cacheDir, 'query-ids.json');

    const fetchMock = vi.fn(async () => new Response('nope', { status: 500 }));

    const store = createRuntimeQueryIdStore({
      cachePath,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    await expect(store.refresh(['CreateTweet'], { force: true })).rejects.toThrow('No client bundles discovered');
  });

  const recordedSnapshot = (ageMs: number, ids: Record<string, string>) =>
    JSON.stringify({
      fetchedAt: new Date(Date.now() - ageMs).toISOString(),
      ttlMs: 60_000,
      ids,
      discovery: { pages: [], bundles: [] },
    });
  const tempCachePath = async () => {
    const cacheDir = path.join(os.tmpdir(), `bird-test-${randomUUID()}`);
    await mkdir(cacheDir, { recursive: true });
    return path.join(cacheDir, 'query-ids.json');
  };
  const proPage = '<script src="https://abs.twimg.com/gryphon-client/client-web/main.abc.js"></script>';

  it('sends the session to the discovery page but not to the bundle host', async () => {
    const bundleFetch = vi.fn(async () => new Response('params={queryId:"NEW",operationName:"Likes"}'));
    const fetchPage = vi.fn(async () => new Response(proPage));
    const store = createRuntimeQueryIdStore({ cachePath: await tempCachePath(), fetchImpl: bundleFetch });

    const info = await store.refresh(['Likes'], { force: true, fetchPage });

    expect(info?.snapshot.ids.Likes).toBe('NEW');
    expect(fetchPage.mock.calls).toEqual([['https://pro.x.com/']]);
    expect(bundleFetch).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(bundleFetch.mock.calls)).not.toContain('ookie');
  });

  it.each([
    {
      name: 'keeps recent IDs missing from the bundles',
      ageMs: 1_000,
      expected: { HomeTimeline: 'OLD', Likes: 'NEW' },
    },
    { name: 'drops expired IDs missing from the bundles', ageMs: 120_000, expected: { Likes: 'NEW' } },
  ])('$name', async ({ ageMs, expected }) => {
    const cachePath = await tempCachePath();
    await writeFile(cachePath, recordedSnapshot(ageMs, { HomeTimeline: 'OLD', Likes: 'OLD' }), 'utf8');
    // A neighbouring operation's ID must not be paired with HomeTimeline.
    const js =
      '{queryId:"NEW",operationName:"Likes"},{operationName:"HomeTimeline"},{queryId:"X",operationName:"Other"}';
    const fetchMock = vi.fn(
      async (url: string | URL) => new Response(String(url).includes('pro.x.com') ? proPage : js),
    );
    const store = createRuntimeQueryIdStore({ cachePath, fetchImpl: fetchMock as unknown as typeof fetch });

    const info = await store.refresh(['Likes', 'HomeTimeline'], { force: true });

    expect(info?.snapshot.ids).toEqual(expected);
  });

  it('does not renew the age of retained IDs', async () => {
    const cachePath = await tempCachePath();
    const recorded = JSON.parse(recordedSnapshot(1_000, { HomeTimeline: 'OLD', Likes: 'OLD' }));
    recorded.retainedAt = { HomeTimeline: new Date(Date.now() - 120_000).toISOString() };
    await writeFile(cachePath, JSON.stringify(recorded), 'utf8');
    const fetchMock = vi.fn(
      async (url: string | URL) =>
        new Response(String(url).includes('pro.x.com') ? proPage : 'queryId:"NEW",operationName:"Likes"'),
    );
    const store = createRuntimeQueryIdStore({ cachePath, fetchImpl: fetchMock as unknown as typeof fetch });

    expect(await store.getQueryId('HomeTimeline')).toBeNull();
    expect((await store.refresh(['Likes'], { force: true }))?.snapshot.ids).toEqual({ Likes: 'NEW' });
  });

  it('ignores expired snapshots when resolving an ID', async () => {
    const cachePath = await tempCachePath();
    await writeFile(cachePath, recordedSnapshot(120_000, { Likes: 'OLD' }), 'utf8');

    expect(await createRuntimeQueryIdStore({ cachePath }).getQueryId('Likes')).toBeNull();
  });

  it('skips a forced refresh when the snapshot is younger than maxAgeMs', async () => {
    const cachePath = await tempCachePath();
    await writeFile(cachePath, recordedSnapshot(1_000, { Likes: 'RECENT' }), 'utf8');
    const fetchMock = vi.fn();
    const store = createRuntimeQueryIdStore({ cachePath, fetchImpl: fetchMock as unknown as typeof fetch });

    const info = await store.refresh(['Likes'], { force: true, maxAgeMs: 30_000 });

    expect(info?.snapshot.ids.Likes).toBe('RECENT');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
