import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCliContext } from '../src/cli/shared.js';
import * as cookies from '../src/lib/cookies.js';

vi.mock('../src/lib/cookies.js', () => ({ resolveCredentials: vi.fn(async () => ({ cookies: {}, warnings: [] })) }));

describe('CLI context', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('prefers flags, then environment variables, then config', () => {
    const ctx = createCliContext([], { BIRD_TIMEOUT_MS: '5000', BIRD_QUOTE_DEPTH: '2' });
    ctx.config.timeoutMs = 20_000;
    ctx.config.quoteDepth = 3;

    expect(ctx.resolveTimeoutFromOptions({ timeout: 100 })).toBe(100);
    expect(ctx.resolveTimeoutFromOptions({})).toBe(5000);
    expect(ctx.resolveQuoteDepthFromOptions({})).toBe(2);
  });

  it('reads a named profile from its own browser unless a source is given', async () => {
    const ctx = createCliContext([], {});
    ctx.config.cookieSource = undefined;

    await ctx.resolveCredentialsFromOptions({ chromeProfile: 'Work' });
    await ctx.resolveCredentialsFromOptions({ chromeProfile: 'Work', cookieSource: ['safari'] });

    ctx.config.cookieSource = ['safari'];
    ctx.config.chromeProfile = 'Default';
    await ctx.resolveCredentialsFromOptions({ firefoxProfile: 'Work' });

    const sources = vi.mocked(cookies.resolveCredentials).mock.calls.map(([options]) => options.cookieSource);
    expect(sources).toEqual([['chrome'], ['safari'], ['firefox']]);
  });

  it('rejects references that are not tweets', () => {
    const ctx = createCliContext([], {});
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
      throw new Error(`exit ${code}`);
    }) as never);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    expect(ctx.extractTweetId('https://x.com/i/web/status/123')).toBe('123');
    expect(ctx.extractTweetId('https://x.com/user/status/123/photo/1?s=20')).toBe('123');
    for (const input of [
      'https://x.com/steipete',
      'https://notx.com/user/status/123',
      'https://x.com/user/status/123abc',
    ]) {
      expect(() => ctx.extractTweetId(input)).toThrow('exit 2');
    }
    expect(exitSpy).toHaveBeenCalledTimes(3);
  });
});
