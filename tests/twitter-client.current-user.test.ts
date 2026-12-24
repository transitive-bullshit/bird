import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TwitterClient } from '../src/lib/twitter-client.js';
import { validCookies } from './twitter-client-fixtures.js';

const originalFetch = global.fetch;

const accountList = (users: unknown[]) => new Response(JSON.stringify({ users }), { status: 200 });
const notFound = () => new Response('not found', { status: 404 });

// X renders the viewer as JSON inside a JavaScript string; other users can appear elsewhere on the page.
const settingsPage = (viewer: unknown) => {
  const literal = JSON.stringify(JSON.stringify({ data: { viewer: { user_results: { result: viewer } } } }));
  return new Response(
    `<a href="/i/connect_people?user_id=1">Show more</a><script>$R[1]={"screen_name":"someone_else"};$R[2]={value:${literal}}</script>`,
    { status: 200 },
  );
};

afterEach(() => {
  global.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe('TwitterClient getCurrentUser', () => {
  let mockFetch: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    mockFetch = vi.fn();
    global.fetch = mockFetch as unknown as typeof fetch;
  });

  it('reads the active account from the account list', async () => {
    mockFetch.mockResolvedValueOnce(accountList([{ user_id: '12345', screen_name: 'tester', name: 'Test User' }]));

    const result = await new TwitterClient({ cookies: validCookies }).getCurrentUser();

    expect(result).toEqual({ success: true, user: { id: '12345', username: 'tester', name: 'Test User' } });
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockFetch).toHaveBeenCalledWith(expect.stringContaining('account/multi/list.json'), expect.any(Object));
  });

  it('tries the second host when the first response is unusable', async () => {
    mockFetch
      .mockResolvedValueOnce(new Response('<html>', { status: 200 }))
      .mockResolvedValueOnce(accountList([{ user_id: '12345', screen_name: 'tester', name: '' }]));

    const result = await new TwitterClient({ cookies: validCookies }).getCurrentUser();

    expect(result.user).toEqual({ id: '12345', username: 'tester', name: 'tester' });
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('falls back to the viewer embedded in the settings page', async () => {
    mockFetch
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce(notFound())
      .mockResolvedValueOnce(
        settingsPage({ rest_id: '999', core: { screen_name: 'fallback', name: 'Fall "Back" \\ User' } }),
      );

    const result = await new TwitterClient({ cookies: validCookies }).getCurrentUser();

    expect(result).toEqual({
      success: true,
      user: { id: '999', username: 'fallback', name: 'Fall "Back" \\ User' },
    });
  });

  it('does not mistake other users on the settings page for the viewer', async () => {
    mockFetch
      .mockResolvedValueOnce(notFound())
      .mockResolvedValueOnce(notFound())
      .mockResolvedValueOnce(settingsPage(undefined));

    const result = await new TwitterClient({ cookies: validCookies }).getCurrentUser();

    expect(result.success).toBe(false);
    expect(result.error).toContain('Could not parse settings page');
  });

  it('surfaces HTTP errors', async () => {
    mockFetch.mockImplementation(async () => new Response('Unauthorized', { status: 401 }));

    const result = await new TwitterClient({ cookies: validCookies }).getCurrentUser();

    expect(result.success).toBe(false);
    expect(result.error).toContain('HTTP 401');
  });
});
