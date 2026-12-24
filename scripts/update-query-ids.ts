#!/usr/bin/env tsx
/**
 * Refreshes src/lib/query-ids.json from the current X client.
 * X only serves the bundles that contain these IDs to signed-in sessions, so this needs the same
 * credentials as the CLI: AUTH_TOKEN and CT0, or a browser that is logged in to x.com.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { resolveCredentials } from '../src/lib/cookies.js';
import { TwitterClient } from '../src/lib/twitter-client.js';
import { QUERY_IDS, TARGET_QUERY_ID_OPERATIONS } from '../src/lib/twitter-client-constants.js';

const QUERY_IDS_PATH = path.resolve(import.meta.dirname, '../src/lib/query-ids.json');

async function main(): Promise<void> {
  const startedAt = Date.now();
  const { cookies, warnings } = await resolveCredentials({});
  if (!cookies.authToken || !cookies.ct0) {
    throw new Error(`Missing X credentials.\n${warnings.join('\n')}`);
  }

  const info = await new TwitterClient({ cookies }).updateQueryIdCache();
  if (!info || Date.parse(info.snapshot.fetchedAt) < startedAt) {
    throw new Error('No query IDs discovered; extraction patterns may need an update.');
  }

  const nextIds: Record<string, string> = {};
  for (const operation of TARGET_QUERY_ID_OPERATIONS) {
    const previous = QUERY_IDS[operation];
    const current = info.snapshot.ids[operation] ?? previous;
    nextIds[operation] = current;
    console.log(`${operation}: ${previous === current ? current : `${previous} → ${current}`}`);
  }

  await fs.writeFile(QUERY_IDS_PATH, `${JSON.stringify(nextIds, null, 2)}\n`, 'utf8');
  console.log(`Updated ${QUERY_IDS_PATH}`);
}

main().catch((error: unknown) => {
  console.error('[error]', error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
