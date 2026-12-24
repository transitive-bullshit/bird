import type { Command } from 'commander';
import { positiveIntOption, resolveTweetLimit } from '../cli/pagination.js';
import type { CliContext } from '../cli/shared.js';
import { TwitterClient } from '../lib/twitter-client.js';
import type { TwitterUser } from '../lib/twitter-client-types.js';

const PAGE_DELAY_MS = 1000;

function printUsers(users: TwitterUser[], ctx: CliContext): void {
  if (users.length === 0) {
    console.log('No users found.');
    return;
  }
  for (const user of users) {
    console.log(`@${user.username} (${user.name})`);
    if (user.description) {
      console.log(`  ${user.description.slice(0, 100)}${user.description.length > 100 ? '...' : ''}`);
    }
    if (user.followersCount !== undefined) {
      console.log(`  ${ctx.p('info')}${user.followersCount.toLocaleString()} followers`);
    }
    console.log('──────────────────────────────────────────────────');
  }
}

function registerUserListCommand(
  program: Command,
  ctx: CliContext,
  command: { name: 'following' | 'followers'; description: string },
): void {
  program
    .command(command.name)
    .description(command.description)
    .option('--user <userId>', `User ID to get ${command.name} for (defaults to current user)`)
    .option('-n, --count <number>', 'Number of users to fetch per page', positiveIntOption, 20)
    .option('--cursor <cursor>', 'Cursor for pagination (from previous response)')
    .option('--all', 'Fetch all users (paginate automatically)')
    .option('--max-pages <number>', 'Stop after N pages when using --all', positiveIntOption)
    .option('--json', 'Output as JSON')
    .action(
      async (cmdOpts: {
        user?: string;
        count: number;
        cursor?: string;
        all?: boolean;
        maxPages?: number;
        json?: boolean;
      }) => {
        const opts = program.opts();
        const timeoutMs = ctx.resolveTimeoutFromOptions(opts);
        const { count, maxPages } = cmdOpts;

        if (maxPages !== undefined && !cmdOpts.all) {
          console.error(`${ctx.p('err')}--max-pages requires --all.`);
          process.exit(1);
        }

        const { cookies, warnings } = await ctx.resolveCredentialsFromOptions(opts);

        for (const warning of warnings) {
          console.error(`${ctx.p('warn')}${warning}`);
        }

        if (!cookies.authToken || !cookies.ct0) {
          console.error(`${ctx.p('err')}Missing required credentials`);
          process.exit(1);
        }

        const client = new TwitterClient({ cookies, timeoutMs });

        let userId = cmdOpts.user;
        if (!userId) {
          const currentUser = await client.getCurrentUser();
          if (!currentUser.success || !currentUser.user?.id) {
            console.error(`${ctx.p('err')}Failed to get current user: ${currentUser.error || 'Unknown error'}`);
            process.exit(1);
          }
          userId = currentUser.user.id;
        }

        const users = new Map<string, TwitterUser>();
        let cursor = cmdOpts.cursor;
        let error: string | undefined;

        for (let page = 1; ; page += 1) {
          if (cmdOpts.all && !cmdOpts.json) {
            console.error(`${ctx.p('info')}Fetching page ${page}...`);
          }

          const result =
            command.name === 'following'
              ? await client.getFollowing(userId, count, cursor)
              : await client.getFollowers(userId, count, cursor);
          if (!result.success || !result.users) {
            error = result.error ?? 'Unknown error';
            break;
          }

          const previousSize = users.size;
          for (const user of result.users) {
            if (!users.has(user.id)) {
              users.set(user.id, user);
            }
          }

          if (!result.nextCursor || result.nextCursor === cursor || users.size === previousSize) {
            cursor = undefined;
            break;
          }
          cursor = result.nextCursor;
          if (!cmdOpts.all || (maxPages && page >= maxPages)) {
            break;
          }

          await new Promise((resolve) => setTimeout(resolve, PAGE_DELAY_MS));
        }

        // A failure partway through still prints what was fetched and where to resume.
        if (error === undefined || users.size > 0) {
          const list = [...users.values()];
          if (cmdOpts.json) {
            const output = cmdOpts.all || cmdOpts.cursor ? { users: list, nextCursor: cursor ?? null } : list;
            console.log(JSON.stringify(output, null, 2));
          } else {
            if (cmdOpts.all) {
              console.error(`${ctx.p('info')}Total: ${list.length} users`);
            }
            printUsers(list, ctx);
            if (cursor) {
              console.error(`${ctx.p('info')}More users available. Use --cursor to continue.`);
              console.error(`${ctx.p('info')}Next cursor: ${cursor}`);
            }
          }
        }
        if (error !== undefined) {
          console.error(`${ctx.p('err')}Failed to fetch ${command.name}: ${error}`);
          // Not process.exit(): it would cut off partial results still being written to a pipe.
          process.exitCode = 1;
        }
      },
    );
}

export function registerUserCommands(program: Command, ctx: CliContext): void {
  registerUserListCommand(program, ctx, {
    name: 'following',
    description: 'Get users that you (or another user) follow',
  });
  registerUserListCommand(program, ctx, {
    name: 'followers',
    description: 'Get users that follow you (or another user)',
  });

  program
    .command('likes')
    .description('Get your liked tweets')
    .option('-n, --count <number>', 'Number of likes to fetch', positiveIntOption, 20)
    .option('--all', 'Fetch all likes (paged)')
    .option('--max-pages <number>', 'Stop after N pages when using --all', positiveIntOption)
    .option('--cursor <string>', 'Resume pagination from a cursor')
    .option('--json', 'Output as JSON')
    .option('--json-full', 'Output as JSON with full raw API response in _raw field')
    .action(
      async (cmdOpts: {
        count: number;
        json?: boolean;
        jsonFull?: boolean;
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

        const usePagination = cmdOpts.all || cmdOpts.cursor;
        if (maxPages !== undefined && !usePagination) {
          console.error(`${ctx.p('err')}--max-pages requires --all or --cursor.`);
          process.exit(1);
        }

        const client = new TwitterClient({ cookies, timeoutMs, quoteDepth });
        const includeRaw = cmdOpts.jsonFull ?? false;
        const result = await client.getLikes(resolveTweetLimit(cmdOpts), {
          includeRaw,
          maxPages,
          cursor: cmdOpts.cursor,
          wholePages: Boolean(usePagination),
        });

        if (result.tweets) {
          ctx.printTweetsResult(result, {
            json: Boolean(cmdOpts.json || cmdOpts.jsonFull),
            usePagination: Boolean(usePagination),
            emptyMessage: 'No liked tweets found.',
          });
        }
        if (!result.success) {
          console.error(`${ctx.p('err')}Failed to fetch likes: ${result.error}`);
          // Not process.exit(): it would cut off partial results still being written to a pipe.
          process.exitCode = 1;
        }
      },
    );

  program
    .command('whoami')
    .description('Show which Twitter account the current credentials belong to')
    .action(async () => {
      const opts = program.opts();
      const timeoutMs = ctx.resolveTimeoutFromOptions(opts);
      const quoteDepth = ctx.resolveQuoteDepthFromOptions(opts);

      const { cookies, warnings } = await ctx.resolveCredentialsFromOptions(opts);

      for (const warning of warnings) {
        console.error(`${ctx.p('warn')}${warning}`);
      }

      if (!cookies.authToken || !cookies.ct0) {
        console.error(`${ctx.p('err')}Missing required credentials`);
        process.exit(1);
      }

      if (cookies.source) {
        console.error(`${ctx.l('source')}${cookies.source}`);
      }

      const client = new TwitterClient({ cookies, timeoutMs, quoteDepth });
      const result = await client.getCurrentUser();

      const credentialSource = cookies.source ?? 'env/auto-detected cookies';

      if (result.success && result.user) {
        console.log(`${ctx.l('user')}@${result.user.username} (${result.user.name})`);
        console.log(`${ctx.l('userId')}${result.user.id}`);
        console.log(`${ctx.l('engine')}graphql`);
        console.log(`${ctx.l('credentials')}${credentialSource}`);
      } else {
        console.error(`${ctx.p('err')}Failed to determine current user: ${result.error ?? 'Unknown error'}`);
        process.exit(1);
      }
    });
}
