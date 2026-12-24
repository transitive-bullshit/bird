import type { SearchResult, TweetData } from './twitter-client-types.js';

export type CursorPage<T> =
  | {
      success: true;
      items: T[];
      cursor?: string;
    }
  | {
      success: false;
      error: string;
    };

export type CursorPaginationResult<T> =
  | {
      success: true;
      items: T[];
      nextCursor?: string;
    }
  | {
      success: false;
      error: string;
      items?: T[];
      nextCursor?: string;
    };

export async function paginateCursor<T>(opts: {
  cursor?: string;
  maxPages?: number;
  pageDelayMs?: number;
  sleep: (ms: number) => Promise<void>;
  getKey: (item: T) => string;
  fetchPage: (cursor?: string) => Promise<CursorPage<T>>;
}): Promise<CursorPaginationResult<T>> {
  const { maxPages, pageDelayMs = 1000 } = opts;
  const seen = new Set<string>();
  const items: T[] = [];
  let cursor: string | undefined = opts.cursor;
  let pagesFetched = 0;

  while (true) {
    if (pagesFetched > 0 && pageDelayMs > 0) {
      await opts.sleep(pageDelayMs);
    }

    const page = await opts.fetchPage(cursor);
    if (!page.success) {
      if (items.length > 0) {
        return { success: false, error: page.error, items, nextCursor: cursor };
      }
      return page;
    }
    pagesFetched += 1;

    for (const item of page.items) {
      const key = opts.getKey(item);
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      items.push(item);
    }

    const pageCursor = page.cursor;
    if (!pageCursor || pageCursor === cursor) {
      return { success: true, items, nextCursor: undefined };
    }

    if (maxPages !== undefined && pagesFetched >= maxPages) {
      return { success: true, items, nextCursor: pageCursor };
    }

    cursor = pageCursor;
  }
}

export type TweetPage = { success: true; tweets: TweetData[]; cursor?: string } | { success: false; error: string };

const TWEET_PAGE_SIZE = 20;

/** Collect timeline pages until `limit` tweets, `maxPages`, or the end of the timeline. */
export async function paginateTweets(opts: {
  limit: number;
  cursor?: string;
  maxPages?: number;
  /** Keep the page that crosses `limit` intact, so resuming from `nextCursor` skips nothing. */
  wholePages?: boolean;
  pageDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  fetchPage: (pageCount: number, cursor?: string) => Promise<TweetPage>;
}): Promise<SearchResult> {
  const { limit, maxPages, wholePages = false, pageDelayMs = 0 } = opts;
  const seen = new Set<string>();
  const tweets: TweetData[] = [];
  let cursor = opts.cursor;
  let pagesFetched = 0;

  while (tweets.length < limit) {
    if (pagesFetched > 0 && pageDelayMs > 0) {
      await opts.sleep?.(pageDelayMs);
    }

    const page = await opts.fetchPage(Math.min(TWEET_PAGE_SIZE, limit - tweets.length), cursor);
    if (!page.success) {
      return tweets.length > 0
        ? { success: false, error: page.error, tweets, nextCursor: cursor }
        : { success: false, error: page.error };
    }
    pagesFetched += 1;

    let added = 0;
    for (const tweet of page.tweets) {
      if (!wholePages && tweets.length >= limit) {
        break;
      }
      if (seen.has(tweet.id)) {
        continue;
      }
      seen.add(tweet.id);
      tweets.push(tweet);
      added += 1;
    }

    if (!page.cursor || page.cursor === cursor || added === 0) {
      return { success: true, tweets, nextCursor: undefined };
    }
    cursor = page.cursor;
    if (maxPages && pagesFetched >= maxPages) {
      break;
    }
  }

  return { success: true, tweets, nextCursor: cursor };
}
