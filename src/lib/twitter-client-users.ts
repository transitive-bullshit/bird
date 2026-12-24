import type { AbstractConstructor, Mixin, TwitterClientBase } from './twitter-client-base.js';
import { TWITTER_API_BASE } from './twitter-client-constants.js';
import { buildFollowingFeatures } from './twitter-client-features.js';
import type { CurrentUserResult, FollowingResult, TwitterUser } from './twitter-client-types.js';
import { extractCursorFromInstructions, parseUsersFromInstructions } from './twitter-client-utils.js';

type RestUser = {
  id_str?: string;
  id?: string | number;
  screen_name?: string;
  name?: string;
  description?: string;
  followers_count?: number;
  friends_count?: number;
  verified?: boolean;
  profile_image_url_https?: string;
  created_at?: string;
};

type UserListOperation = 'Following' | 'Followers';

const REST_CURSOR_REGEX = /^-?\d+$/;

type AccountListUser = { user_id?: string; screen_name?: string; name?: string };
type ViewerUser = { rest_id?: string; core?: { screen_name?: string; name?: string } };

const JSON_STRING_REGEX = /"(?:[^"\\]|\\.)*"/g;

function toCurrentUser(id?: string, username?: string, name?: string): CurrentUserResult['user'] {
  return id && username ? { id, username, name: name || username } : undefined;
}

/** X's server-rendered pages embed GraphQL responses as JSON documents inside JavaScript string literals. */
function parseViewerFromHtml(html: string): ViewerUser | undefined {
  for (const [literal] of html.matchAll(JSON_STRING_REGEX)) {
    if (!literal.includes('viewer') || !literal.includes('user_results')) {
      continue;
    }
    try {
      const payload = JSON.parse(JSON.parse(literal)) as {
        data?: { viewer?: { user_results?: { result?: ViewerUser } } };
      };
      const viewer = payload.data?.viewer?.user_results?.result;
      if (viewer) {
        return viewer;
      }
    } catch {
      // Not a GraphQL response; keep looking.
    }
  }
  return undefined;
}

export interface TwitterClientUserMethods {
  getCurrentUser(): Promise<CurrentUserResult>;
  getFollowing(userId: string, count?: number, cursor?: string): Promise<FollowingResult>;
  getFollowers(userId: string, count?: number, cursor?: string): Promise<FollowingResult>;
}

export function withUsers<TBase extends AbstractConstructor<TwitterClientBase>>(
  Base: TBase,
): Mixin<TBase, TwitterClientUserMethods> {
  abstract class TwitterClientUsers extends Base {
    // biome-ignore lint/suspicious/noExplicitAny: TS mixin constructor requirement.
    constructor(...args: any[]) {
      super(...args);
    }

    private async getFollowingQueryIds(): Promise<string[]> {
      const primary = await this.getQueryId('Following');
      return Array.from(new Set([primary, 'BEkNpEt5pNETESoqMsTEGA']));
    }

    private async getFollowersQueryIds(): Promise<string[]> {
      const primary = await this.getQueryId('Followers');
      return Array.from(new Set([primary, 'kuFUYP9eV1FPoEy4N-pi7w']));
    }

    private parseUsersFromRestResponse(users: RestUser[] | undefined): TwitterUser[] {
      return (users ?? [])
        .map((u) => {
          const id = typeof u.id_str === 'string' ? u.id_str : typeof u.id === 'number' ? String(u.id) : null;
          const username = typeof u.screen_name === 'string' ? u.screen_name : null;
          if (!id || !username) {
            return null;
          }
          return {
            id,
            username,
            name: typeof u.name === 'string' && u.name.length > 0 ? u.name : username,
            description: typeof u.description === 'string' ? u.description : undefined,
            followersCount: typeof u.followers_count === 'number' ? u.followers_count : undefined,
            followingCount: typeof u.friends_count === 'number' ? u.friends_count : undefined,
            isBlueVerified: typeof u.verified === 'boolean' ? u.verified : undefined,
            profileImageUrl: typeof u.profile_image_url_https === 'string' ? u.profile_image_url_https : undefined,
            createdAt: typeof u.created_at === 'string' ? u.created_at : undefined,
          };
        })
        .filter((u) => u !== null);
    }

    private async getUserListViaRest(
      operation: UserListOperation,
      userId: string,
      count: number,
      cursor?: string,
    ): Promise<FollowingResult> {
      const params = new URLSearchParams({
        user_id: userId,
        count: String(count),
        skip_status: 'true',
        include_user_entities: 'false',
        ...(cursor ? { cursor } : {}),
      });
      const path = operation === 'Followers' ? 'followers' : 'friends';
      const urls = [
        `https://x.com/i/api/1.1/${path}/list.json?${params.toString()}`,
        `https://api.twitter.com/1.1/${path}/list.json?${params.toString()}`,
      ];

      let lastError: string | undefined;

      for (const url of urls) {
        try {
          const response = await this.fetchWithTimeout(url, {
            method: 'GET',
            headers: this.getHeaders(),
          });

          if (!response.ok) {
            const text = await response.text();
            lastError = `HTTP ${response.status}: ${text.slice(0, 200)}`;
            continue;
          }

          const data = (await response.json()) as { users?: RestUser[]; next_cursor_str?: string };
          const nextCursor = data.next_cursor_str;
          return {
            success: true,
            users: this.parseUsersFromRestResponse(data.users),
            // REST marks the last page with cursor "0".
            nextCursor: nextCursor && nextCursor !== '0' ? nextCursor : undefined,
          };
        } catch (error) {
          lastError = error instanceof Error ? error.message : String(error);
        }
      }

      return { success: false, error: lastError ?? `Unknown error fetching ${operation.toLowerCase()}` };
    }

    /**
     * Fetch the account associated with the current cookies
     */
    async getCurrentUser(): Promise<CurrentUserResult> {
      let lastError: string | undefined;

      const accountListUrls = [
        'https://x.com/i/api/1.1/account/multi/list.json',
        'https://api.x.com/1.1/account/multi/list.json',
      ];
      for (const url of accountListUrls) {
        try {
          const response = await this.fetchWithTimeout(url, {
            method: 'GET',
            headers: this.getHeaders(),
          });
          if (!response.ok) {
            const text = await response.text();
            lastError = `HTTP ${response.status}: ${text.slice(0, 200)}`;
            continue;
          }
          const data = (await response.json()) as { users?: AccountListUser[] };
          // The active account comes first; others appear only if the caller supplied extra account cookies.
          const account = data.users?.[0];
          const user = toCurrentUser(account?.user_id, account?.screen_name, account?.name);
          if (user) {
            this.clientUserId = user.id;
            return { success: true, user };
          }
          lastError = 'Could not determine current user from response';
        } catch (error) {
          lastError = error instanceof Error ? error.message : String(error);
        }
      }

      // Fallback: the signed-in settings page embeds the viewer it was rendered for.
      try {
        const response = await this.fetchWithTimeout('https://x.com/settings/account', {
          headers: this.getPageHeaders(),
        });
        if (response.ok) {
          const viewer = parseViewerFromHtml(await response.text());
          const user = toCurrentUser(viewer?.rest_id, viewer?.core?.screen_name, viewer?.core?.name);
          if (user) {
            this.clientUserId = user.id;
            return { success: true, user };
          }
          lastError = 'Could not parse settings page for user info';
        } else {
          lastError = `HTTP ${response.status} (settings page)`;
        }
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error);
      }

      return { success: false, error: lastError ?? 'Unknown error fetching current user' };
    }

    /**
     * Get users that a user is following
     */
    async getFollowing(userId: string, count = 20, cursor?: string): Promise<FollowingResult> {
      return this.getUserList('Following', userId, count, cursor);
    }

    /**
     * Get users that follow a user
     */
    async getFollowers(userId: string, count = 20, cursor?: string): Promise<FollowingResult> {
      return this.getUserList('Followers', userId, count, cursor);
    }

    private async getUserList(
      operation: UserListOperation,
      userId: string,
      count: number,
      cursor?: string,
    ): Promise<FollowingResult> {
      // The two APIs' cursors are not interchangeable, so keep paging with the one that issued this cursor.
      if (cursor && REST_CURSOR_REGEX.test(cursor)) {
        return this.getUserListViaRest(operation, userId, count, cursor);
      }

      const variables = {
        userId,
        count,
        includePromotedContent: false,
        ...(cursor ? { cursor } : {}),
      };
      const params = new URLSearchParams({
        variables: JSON.stringify(variables),
        features: JSON.stringify(buildFollowingFeatures()),
      });

      const tryOnce = async () => {
        let lastError: string | undefined;
        let had404 = false;
        const queryIds =
          operation === 'Followers' ? await this.getFollowersQueryIds() : await this.getFollowingQueryIds();

        for (const queryId of queryIds) {
          const url = `${TWITTER_API_BASE}/${queryId}/${operation}?${params.toString()}`;

          try {
            const response = await this.fetchWithTimeout(url, {
              method: 'GET',
              headers: this.getHeaders(),
            });

            if (response.status === 404) {
              had404 = true;
              lastError = `HTTP ${response.status}`;
              continue;
            }

            if (!response.ok) {
              const text = await response.text();
              return { success: false as const, error: `HTTP ${response.status}: ${text.slice(0, 200)}`, had404 };
            }

            const data = (await response.json()) as {
              data?: {
                user?: {
                  result?: {
                    timeline?: {
                      timeline?: {
                        instructions?: Array<{ type?: string; entries?: Array<{ content?: unknown }> }>;
                      };
                    };
                  };
                };
              };
              errors?: Array<{ message: string }>;
            };

            const instructions = data.data?.user?.result?.timeline?.timeline?.instructions;
            if (data.errors && data.errors.length > 0 && !instructions) {
              return { success: false as const, error: data.errors.map((e) => e.message).join(', '), had404 };
            }

            const users = parseUsersFromInstructions(instructions);
            const nextCursor = extractCursorFromInstructions(instructions);

            return { success: true as const, users, nextCursor };
          } catch (error) {
            lastError = error instanceof Error ? error.message : String(error);
          }
        }

        return {
          success: false as const,
          error: lastError ?? `Unknown error fetching ${operation.toLowerCase()}`,
          had404,
        };
      };

      let attempt = await tryOnce();
      if (!attempt.success && attempt.had404) {
        await this.refreshQueryIds();
        attempt = await tryOnce();

        // GraphQL regularly 404s here even with current query IDs, so start over on the web client's v1.1 endpoint.
        // Mid-pagination that would silently restart from page one; report the error instead.
        if (!attempt.success && !cursor) {
          const restAttempt = await this.getUserListViaRest(operation, userId, count);
          if (restAttempt.success) {
            return restAttempt;
          }
        }
      }

      return attempt.success
        ? { success: true, users: attempt.users, nextCursor: attempt.nextCursor }
        : { success: false, error: attempt.error };
    }
  }

  return TwitterClientUsers;
}
