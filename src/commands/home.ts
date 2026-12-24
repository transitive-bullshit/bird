import type { Command } from 'commander';
import { positiveIntOption } from '../cli/pagination.js';
import type { CliContext } from '../cli/shared.js';
import { TwitterClient } from '../lib/twitter-client.js';

export function registerHomeCommand(program: Command, ctx: CliContext): void {
  program
    .command('home')
    .description('Get your home timeline ("For You" feed)')
    .option('-n, --count <number>', 'Number of tweets to fetch', positiveIntOption, 20)
    .option('--following', 'Get "Following" feed (chronological) instead of "For You"')
    .option('--json', 'Output as JSON')
    .option('--json-full', 'Output as JSON with full raw API response in _raw field')
    .action(async (cmdOpts: { count: number; following?: boolean; json?: boolean; jsonFull?: boolean }) => {
      const opts = program.opts();
      const timeoutMs = ctx.resolveTimeoutFromOptions(opts);
      const quoteDepth = ctx.resolveQuoteDepthFromOptions(opts);
      const { count } = cmdOpts;

      const { cookies, warnings } = await ctx.resolveCredentialsFromOptions(opts);

      for (const warning of warnings) {
        console.error(`${ctx.p('warn')}${warning}`);
      }

      if (!cookies.authToken || !cookies.ct0) {
        console.error(`${ctx.p('err')}Missing required credentials`);
        process.exit(1);
      }

      const client = new TwitterClient({ cookies, timeoutMs, quoteDepth });
      const includeRaw = cmdOpts.jsonFull ?? false;

      const result = cmdOpts.following
        ? await client.getHomeLatestTimeline(count, { includeRaw })
        : await client.getHomeTimeline(count, { includeRaw });

      if (result.tweets) {
        const feedType = cmdOpts.following ? 'Following' : 'For You';
        const emptyMessage = `No tweets found in ${feedType} timeline.`;
        const isJson = Boolean(cmdOpts.json || cmdOpts.jsonFull);
        ctx.printTweets(result.tweets, { json: isJson, emptyMessage });
      }
      if (!result.success) {
        console.error(`${ctx.p('err')}Failed to fetch home timeline: ${result.error}`);
        // Not process.exit(): it would cut off partial results still being written to a pipe.
        process.exitCode = 1;
      }
    });
}
