const TWEET_URL_REGEX =
  /^(?:https?:\/\/)?(?:(?:www|mobile|m)\.)?(?:twitter\.com|x\.com)\/(?:\w+\/status|i\/web\/status)\/(\d+)(?=$|[/?#])/i;

/**
 * Extract tweet ID from a Twitter/X URL or return the input unchanged if it's already an ID.
 */
export function extractTweetId(input: string): string {
  const trimmed = input.trim();
  return TWEET_URL_REGEX.exec(trimmed)?.[1] ?? trimmed;
}

export function isTweetUrl(input: string): boolean {
  return TWEET_URL_REGEX.test(input);
}
