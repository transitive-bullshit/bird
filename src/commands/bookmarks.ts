import type { Command } from 'commander';
import { positiveIntOption, resolveTweetLimit } from '../cli/pagination.js';
import type { CliContext } from '../cli/shared.js';
import { extractBookmarkFolderId } from '../lib/extract-bookmark-folder-id.js';
import { TwitterClient } from '../lib/twitter-client.js';

export function registerBookmarksCommand(program: Command, ctx: CliContext): void {
  program
    .command('bookmarks')
    .description('Get your bookmarked tweets')
    .option('-n, --count <number>', 'Number of bookmarks to fetch', positiveIntOption, 20)
    .option('--folder-id <id>', 'Bookmark folder (collection) id')
    .option('--all', 'Fetch all bookmarks (paged)')
    .option('--max-pages <number>', 'Stop after N pages when using --all', positiveIntOption)
    .option('--cursor <string>', 'Resume pagination from a cursor')
    .option('--json', 'Output as JSON')
    .option('--json-full', 'Output as JSON with full raw API response in _raw field')
    .action(
      async (cmdOpts: {
        count: number;
        json?: boolean;
        jsonFull?: boolean;
        folderId?: string;
        all?: boolean;
        maxPages?: number;
        cursor?: string;
      }) => {
        const opts = program.opts();
        const timeoutMs = ctx.resolveTimeoutFromOptions(opts);
        const quoteDepth = ctx.resolveQuoteDepthFromOptions(opts);
        const { maxPages } = cmdOpts;

        const { cookies, warnings } = await ctx.resolveCredentialsFromOptions(opts);

        for (const warning of warnings) {
          console.error(`${ctx.p('warn')}${warning}`);
        }

        if (!cookies.authToken || !cookies.ct0) {
          console.error(`${ctx.p('err')}Missing required credentials`);
          process.exit(1);
        }

        const usePagination = Boolean(cmdOpts.all || cmdOpts.cursor);
        if (maxPages !== undefined && !usePagination) {
          console.error(`${ctx.p('err')}--max-pages requires --all or --cursor.`);
          process.exit(1);
        }

        const client = new TwitterClient({ cookies, timeoutMs, quoteDepth });
        const folderId = cmdOpts.folderId ? extractBookmarkFolderId(cmdOpts.folderId) : null;
        if (cmdOpts.folderId && !folderId) {
          console.error(`${ctx.p('err')}Invalid --folder-id. Expected numeric ID or https://x.com/i/bookmarks/<id>.`);
          process.exit(1);
        }
        const includeRaw = cmdOpts.jsonFull ?? false;
        const limit = resolveTweetLimit(cmdOpts);
        const options = { includeRaw, maxPages, cursor: cmdOpts.cursor, wholePages: usePagination };
        const result = folderId
          ? await client.getBookmarkFolderTimeline(folderId, limit, options)
          : await client.getBookmarks(limit, options);

        if (result.tweets) {
          ctx.printTweetsResult(result, {
            json: Boolean(cmdOpts.json || cmdOpts.jsonFull),
            usePagination,
            emptyMessage: folderId ? 'No bookmarks found in folder.' : 'No bookmarks found.',
          });
        }
        if (!result.success) {
          console.error(`${ctx.p('err')}Failed to fetch bookmarks: ${result.error}`);
          // Not process.exit(): it would cut off partial results still being written to a pipe.
          process.exitCode = 1;
        }
      },
    );
}
