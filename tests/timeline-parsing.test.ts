import { describe, expect, it } from 'vitest';
import type { GraphqlTweetResult } from '../src/lib/twitter-client-types.js';
import {
  extractCursorFromInstructions,
  findTweetInInstructions,
  mapTweetResult,
  parseTweetsFromInstructions,
} from '../src/lib/twitter-client-utils.js';

const tweet = (id: string, legacy: GraphqlTweetResult['legacy'] = {}): GraphqlTweetResult => ({
  __typename: 'Tweet',
  rest_id: id,
  core: { user_results: { result: { rest_id: '1', core: { screen_name: 'author', name: 'Author' } } } },
  legacy: { full_text: `tweet ${id}`, ...legacy },
});
const entry = (result: GraphqlTweetResult, extra = {}) => ({
  content: { itemContent: { tweet_results: { result }, ...extra } },
});

describe('timeline parsing', () => {
  it('unwraps limited-visibility tweets', () => {
    const instructions = [{ entries: [entry({ __typename: 'TweetWithVisibilityResults', tweet: tweet('1') })] }];

    expect(parseTweetsFromInstructions(instructions, 0).map((t) => t.id)).toEqual(['1']);
    expect(findTweetInInstructions(instructions, '1')?.rest_id).toBe('1');
  });

  it('skips promoted tweets', () => {
    const instructions = [{ entries: [entry(tweet('1'), { promotedMetadata: {} }), entry(tweet('2'))] }];

    expect(parseTweetsFromInstructions(instructions, 0).map((t) => t.id)).toEqual(['2']);
  });

  it.each([
    { name: 'a cursor entry', instruction: { entries: [{ content: { cursorType: 'Bottom', value: 'next' } }] } },
    {
      name: 'a cursor nested in itemContent',
      instruction: { entries: [{ content: { itemContent: { cursorType: 'Bottom', value: 'next' } } }] },
    },
    {
      name: 'a TimelineReplaceEntry cursor',
      instruction: { entry: { content: { cursorType: 'Bottom', value: 'next' } } },
    },
  ])('reads $name', ({ instruction }) => {
    const top = { entry: { content: { cursorType: 'Top', value: 'previous' } } };

    expect(extractCursorFromInstructions([top, instruction])).toBe('next');
  });

  it('restores the full text of retweets', () => {
    const original = tweet('1', { full_text: 'a long original post that X cuts off' });
    const retweet = tweet('2', {
      full_text: 'RT @author: a long orig…',
      retweeted_status_result: { result: { tweet: original } },
    });

    expect(mapTweetResult(retweet, 0)?.text).toBe('RT @author: a long original post that X cuts off');
  });
});
