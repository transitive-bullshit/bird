import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TwitterClient } from '../src/lib/twitter-client.js';
import { validCookies } from './twitter-client-fixtures.js';

const originalFetch = global.fetch;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const requestUrl = (input: Parameters<typeof fetch>[0]) => (input instanceof Request ? input.url : input.toString());
const restUser = (id: string) => ({ id_str: id, screen_name: `user${id}` });

describe('TwitterClient resilience', () => {
  let mockFetch: ReturnType<typeof vi.fn<typeof fetch>>;

  beforeEach(() => {
    mockFetch = vi.fn<typeof fetch>();
    global.fetch = mockFetch;
  });

  afterEach(() => {
    global.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('reports a created tweet as posted even when X attaches errors', async () => {
    mockFetch.mockResolvedValueOnce(
      json({
        data: { create_tweet: { tweet_results: { result: { tweet: { rest_id: '42' } } } } },
        errors: [{ message: 'partial failure', code: 226 }],
      }),
    );

    const result = await new TwitterClient({ cookies: validCookies }).tweet('hello');

    expect(result).toEqual({ success: true, tweetId: '42' });
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('applies the timeout to a stalled response body', async () => {
    mockFetch.mockImplementation(async (_url, init) => {
      const body = new ReadableStream({
        start(controller) {
          init?.signal?.addEventListener('abort', () => controller.error(new Error('aborted')));
        },
      });
      return new Response(body, { status: 200 });
    });

    const result = await new TwitterClient({ cookies: validCookies, timeoutMs: 20 }).getCurrentUser();

    expect(result).toEqual({ success: false, error: 'aborted' });
  });

  it('pages followers through REST once GraphQL is unavailable', async () => {
    mockFetch.mockImplementation(async (url) => {
      const { pathname, searchParams } = new URL(requestUrl(url));
      if (!pathname.endsWith('/followers/list.json')) {
        return new Response('', { status: 404 });
      }
      return searchParams.get('cursor') === '1500'
        ? json({ users: [restUser('2')], next_cursor_str: '0' })
        : json({ users: [restUser('1')], next_cursor_str: '1500' });
    });
    const client = new TwitterClient({ cookies: validCookies });

    const first = await client.getFollowers('9', 1);
    expect(first).toMatchObject({ success: true, users: [{ id: '1' }], nextCursor: '1500' });

    mockFetch.mockClear();
    const second = await client.getFollowers('9', 1, first.nextCursor);
    expect(second).toMatchObject({ success: true, users: [{ id: '2' }] });
    expect(second.nextCursor).toBeUndefined();
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('does not restart from page one when GraphQL fails mid-pagination', async () => {
    mockFetch.mockImplementation(async (url) =>
      requestUrl(url).includes('/list.json') ? json({ users: [restUser('1')] }) : new Response('', { status: 404 }),
    );

    const result = await new TwitterClient({ cookies: validCookies }).getFollowing('9', 1, '18|20');

    expect(result).toEqual({ success: false, error: 'HTTP 404' });
  });

  it('does not report a missing user when lookup endpoints are retired', async () => {
    mockFetch.mockImplementation(async () => json({ errors: [{ message: 'no such page', code: 34 }] }, 404));

    const result = await new TwitterClient({ cookies: validCookies }).getUserIdByUsername('someone');

    expect(result.success).toBe(false);
    expect(result.error).toContain('HTTP 404');
  });

  it('looks up the conversation when a resumed page lacks the requested tweet', async () => {
    const entry = (id: string, conversation: string) => ({
      content: {
        itemContent: {
          tweet_results: {
            result: {
              rest_id: id,
              core: { user_results: { result: { rest_id: '1', core: { screen_name: 'a', name: 'A' } } } },
              legacy: { full_text: id, conversation_id_str: conversation },
            },
          },
        },
      },
    });
    mockFetch.mockImplementation(async (url) => {
      const { cursor } = JSON.parse(new URL(requestUrl(url)).searchParams.get('variables') ?? '{}');
      const entries = cursor ? [entry('8', 'other'), entry('9', 'other'), entry('3', 'root')] : [entry('2', 'root')];
      return json({ data: { threaded_conversation_with_injections_v2: { instructions: [{ entries }] } } });
    });

    const result = await new TwitterClient({ cookies: validCookies }).getThreadPaged('2', { cursor: 'c1' });

    expect(result.tweets?.map((t) => t.id)).toEqual(['3']);
  });

  it('fails when media never finishes processing', async () => {
    const processing = { state: 'in_progress', check_after_secs: 1 };
    mockFetch.mockImplementation(async (_url, init) => {
      const command =
        init?.body instanceof URLSearchParams || init?.body instanceof FormData ? init.body.get('command') : '';
      return json(command === 'INIT' ? { media_id_string: '7' } : { processing_info: processing });
    });
    const client = new TwitterClient({ cookies: validCookies });
    vi.spyOn(client as unknown as { sleep: () => Promise<void> }, 'sleep').mockResolvedValue(undefined);

    const result = await client.uploadMedia({ data: new Uint8Array([1]), mimeType: 'video/mp4' });

    expect(result.success).toBe(false);
    expect(result.error).toContain('still processing');
  });
});
