import { Command } from 'commander';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CliContext } from '../src/cli/shared.js';
import { registerSearchCommands } from '../src/commands/search.js';
import { TwitterClient } from '../src/lib/twitter-client.js';

describe('search command', () => {
  let program: Command;
  let mockContext: Partial<CliContext>;

  beforeEach(() => {
    program = new Command();
    mockContext = {
      resolveTimeoutFromOptions: () => undefined,
      resolveQuoteDepthFromOptions: () => undefined,
      resolveCredentialsFromOptions: async () => ({
        cookies: { authToken: 'auth', ct0: 'ct0', cookieHeader: 'auth=auth; ct0=ct0' },
        warnings: [],
      }),
      p: () => '',
      printTweetsResult: vi.fn(),
    };
  });

  it('requires --all or --cursor when --max-pages is provided', async () => {
    registerSearchCommands(program, mockContext as CliContext);
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
      throw new Error(`exit ${code}`);
    }) as never);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    try {
      await expect(program.parseAsync(['node', 'bird', 'search', 'cats', '--max-pages', '2'])).rejects.toThrow(
        'exit 1',
      );
      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('--max-pages requires --all or --cursor'));
    } finally {
      exitSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });

  it('requires positive --count when not paging', async () => {
    registerSearchCommands(program, mockContext as CliContext);
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
      throw new Error(`exit ${code}`);
    }) as never);
    const errorSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);

    try {
      await expect(program.parseAsync(['node', 'bird', 'search', 'cats', '--count', '0'])).rejects.toThrow('exit 1');
      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('Expected a positive integer.'));
    } finally {
      exitSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });

  it('requires positive --max-pages when paging', async () => {
    registerSearchCommands(program, mockContext as CliContext);
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
      throw new Error(`exit ${code}`);
    }) as never);
    const errorSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);

    try {
      await expect(program.parseAsync(['node', 'bird', 'search', 'cats', '--all', '--max-pages', '0'])).rejects.toThrow(
        'exit 1',
      );
      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('Expected a positive integer.'));
    } finally {
      exitSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });

  it.each([
    { name: '--all fetches without a limit', args: ['--all'], limit: Number.POSITIVE_INFINITY, cursor: undefined },
    { name: '--cursor resumes for --count more tweets', args: ['--cursor', 'c1', '-n', '7'], limit: 7, cursor: 'c1' },
    {
      name: '--cursor with --max-pages is limited by pages',
      args: ['--cursor', 'c1', '--max-pages', '2'],
      limit: Number.POSITIVE_INFINITY,
      cursor: 'c1',
    },
  ])('$name', async ({ args, limit, cursor }) => {
    registerSearchCommands(program, mockContext as CliContext);
    const searchSpy = vi.spyOn(TwitterClient.prototype, 'search').mockResolvedValue({ success: true, tweets: [] });

    try {
      await program.parseAsync(['node', 'bird', 'search', 'cats', '--json', ...args]);
      expect(searchSpy).toHaveBeenCalledWith('cats', limit, expect.objectContaining({ cursor, wholePages: true }));
      expect(mockContext.printTweetsResult).toHaveBeenCalledWith(expect.objectContaining({ tweets: [] }), {
        json: true,
        usePagination: true,
        emptyMessage: 'No tweets found.',
      });
    } finally {
      searchSpy.mockRestore();
    }
  });

  it('prints partial results before failing', async () => {
    registerSearchCommands(program, mockContext as CliContext);
    const partial = { success: false as const, error: 'HTTP 500', tweets: [], nextCursor: 'c2' };
    const searchSpy = vi.spyOn(TwitterClient.prototype, 'search').mockResolvedValue(partial);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    try {
      await program.parseAsync(['node', 'bird', 'search', 'cats', '--all']);
      expect(process.exitCode).toBe(1);
      expect(mockContext.printTweetsResult).toHaveBeenCalledWith(partial, expect.anything());
      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('HTTP 500'));
    } finally {
      searchSpy.mockRestore();
      process.exitCode = undefined;
      errorSpy.mockRestore();
    }
  });
});
