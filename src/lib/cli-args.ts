import { isTweetUrl } from './extract-tweet-id.js';

export type CliInvocation = {
  argv: string[] | null;
  showHelp: boolean;
};

const READ_FLAGS = new Set(['--json', '--json-full']);
const TWEET_ID_REGEX = /^\d{8,}$/;

export function looksLikeTweetInput(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) {
    return false;
  }
  return isTweetUrl(trimmed) || TWEET_ID_REGEX.test(trimmed);
}

export function resolveCliInvocation(rawArgs: string[], knownCommands: Set<string>): CliInvocation {
  if (rawArgs.length === 0) {
    return { argv: null, showHelp: true };
  }

  const hasKnownCommand = rawArgs.some((arg) => knownCommands.has(arg));

  if (!hasKnownCommand) {
    const tweetArgIndex = rawArgs.findIndex(looksLikeTweetInput);
    if (tweetArgIndex >= 0) {
      const rewrittenArgs = [...rawArgs];
      // Flags that belong to `read` have to follow it.
      const readFlagIndex = rawArgs.findIndex((arg) => READ_FLAGS.has(arg));
      const readIndex = readFlagIndex >= 0 ? Math.min(readFlagIndex, tweetArgIndex) : tweetArgIndex;
      rewrittenArgs.splice(readIndex, 0, 'read');
      return { argv: ['node', 'bird', ...rewrittenArgs], showHelp: false };
    }
  }

  return { argv: null, showHelp: false };
}
