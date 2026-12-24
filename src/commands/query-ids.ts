import type { Command } from 'commander';
import type { CliContext } from '../cli/shared.js';
import {
  type FeatureOverrides,
  getFeatureOverridesSnapshot,
  refreshFeatureOverridesCache,
} from '../lib/runtime-features.js';
import { runtimeQueryIds } from '../lib/runtime-query-ids.js';
import { TwitterClient } from '../lib/twitter-client.js';

function countFeatureOverrides(overrides: FeatureOverrides): number {
  let count = 0;
  if (overrides.global) {
    count += Object.keys(overrides.global).length;
  }
  if (overrides.sets) {
    for (const setOverrides of Object.values(overrides.sets)) {
      count += Object.keys(setOverrides).length;
    }
  }
  return count;
}

export function registerQueryIdsCommand(program: Command, ctx: CliContext): void {
  program
    .command('query-ids')
    .description('Show or refresh cached Twitter GraphQL query IDs')
    .option('--json', 'Output as JSON')
    .option('--fresh', 'Force refresh (requires X credentials)', false)
    .action(async (cmdOpts: { json?: boolean; fresh?: boolean }) => {
      if (cmdOpts.fresh) {
        const opts = program.opts();
        const { cookies, warnings } = await ctx.resolveCredentialsFromOptions(opts);
        for (const warning of warnings) {
          console.error(`${ctx.p('warn')}${warning}`);
        }
        if (!cookies.authToken || !cookies.ct0) {
          console.error(`${ctx.p('err')}Missing required credentials`);
          process.exit(1);
        }
        const client = new TwitterClient({ cookies, timeoutMs: ctx.resolveTimeoutFromOptions(opts) });
        console.error(`${ctx.p('info')}Refreshing GraphQL query IDs…`);
        const startedAt = Date.now();
        try {
          const refreshed = await client.updateQueryIdCache();
          if (!refreshed || Date.parse(refreshed.snapshot.fetchedAt) < startedAt) {
            throw new Error('X client bundles contained no known operations');
          }
        } catch (error) {
          console.error(
            `${ctx.p('err')}Failed to refresh query IDs: ${error instanceof Error ? error.message : String(error)}`,
          );
          process.exit(1);
        }
        console.error(`${ctx.p('info')}Refreshing feature overrides…`);
        await refreshFeatureOverridesCache();
      }

      const featureSnapshot = getFeatureOverridesSnapshot();
      const info = await runtimeQueryIds.getSnapshotInfo();
      if (!info) {
        if (cmdOpts.json) {
          console.log(
            JSON.stringify(
              {
                cached: false,
                cachePath: runtimeQueryIds.cachePath,
                featuresPath: featureSnapshot.cachePath,
                features: featureSnapshot.overrides,
              },
              null,
              2,
            ),
          );
          return;
        }
        console.log(`${ctx.p('warn')}No cached query IDs yet.`);
        console.log(`${ctx.p('info')}Run: bird query-ids --fresh`);
        console.log(`features_path: ${featureSnapshot.cachePath}`);
        return;
      }

      if (cmdOpts.json) {
        console.log(
          JSON.stringify(
            {
              cached: true,
              cachePath: info.cachePath,
              fetchedAt: info.snapshot.fetchedAt,
              isFresh: info.isFresh,
              ageMs: info.ageMs,
              ids: info.snapshot.ids,
              discovery: info.snapshot.discovery,
              featuresPath: featureSnapshot.cachePath,
              features: featureSnapshot.overrides,
            },
            null,
            2,
          ),
        );
        return;
      }

      console.log(`${ctx.p('ok')}GraphQL query IDs cached`);
      console.log(`path: ${info.cachePath}`);
      console.log(`fetched_at: ${info.snapshot.fetchedAt}`);
      console.log(`fresh: ${info.isFresh ? 'yes' : 'no'}`);
      console.log(`ops: ${Object.keys(info.snapshot.ids).length}`);
      console.log(`features_path: ${featureSnapshot.cachePath}`);
      console.log(`features: ${countFeatureOverrides(featureSnapshot.overrides)}`);
    });
}
