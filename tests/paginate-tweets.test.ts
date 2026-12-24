import { describe, expect, it, vi } from 'vitest';
import { paginateTweets, type TweetPage } from '../src/lib/paginate-cursor.js';
import type { TweetData } from '../src/lib/twitter-client-types.js';

const tweet = (id: string): TweetData => ({ id, text: id, author: { username: 'u', name: 'U' } });
const page = (ids: string[], cursor?: string): TweetPage => ({ success: true, tweets: ids.map(tweet), cursor });
const pager = (...pages: TweetPage[]) => {
  const queue = [...pages];
  return vi.fn(async (_count: number, _cursor?: string) => queue.shift() ?? page([]));
};
const ids = (tweets?: TweetData[]) => tweets?.map((t) => t.id);

describe('paginateTweets', () => {
  it('truncates to the limit by default', async () => {
    const result = await paginateTweets({ limit: 2, fetchPage: pager(page(['1', '2', '3'], 'c1')) });

    expect(ids(result.tweets)).toEqual(['1', '2']);
  });

  it('keeps the last page whole so that resuming skips nothing', async () => {
    const fetchPage = pager(page(['1', '2', '3'], 'c1'), page(['4'], 'c2'));
    const result = await paginateTweets({ limit: 2, wholePages: true, fetchPage });

    expect(ids(result.tweets)).toEqual(['1', '2', '3']);
    expect(result.nextCursor).toBe('c1');
    expect(fetchPage).toHaveBeenCalledTimes(1);
  });

  it('returns what it has and the failed cursor when a later page fails', async () => {
    const fetchPage = pager(page(['1'], 'c1'), { success: false, error: 'HTTP 500' });
    const result = await paginateTweets({ limit: Number.POSITIVE_INFINITY, fetchPage });

    expect(result).toMatchObject({ success: false, error: 'HTTP 500', nextCursor: 'c1' });
    expect(ids(result.tweets)).toEqual(['1']);
  });

  it('stops when a page adds nothing new', async () => {
    const fetchPage = pager(page(['1'], 'c1'), page(['1'], 'c2'), page(['2'], 'c3'));
    const result = await paginateTweets({ limit: Number.POSITIVE_INFINITY, fetchPage });

    expect(ids(result.tweets)).toEqual(['1']);
    expect(result.nextCursor).toBeUndefined();
  });

  it('stops at maxPages with a cursor to continue from', async () => {
    const fetchPage = pager(page(['1'], 'c1'), page(['2'], 'c2'), page(['3'], 'c3'));
    const result = await paginateTweets({ limit: Number.POSITIVE_INFINITY, maxPages: 2, fetchPage });

    expect(ids(result.tweets)).toEqual(['1', '2']);
    expect(result.nextCursor).toBe('c2');
  });
});
