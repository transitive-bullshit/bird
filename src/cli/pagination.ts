import { InvalidArgumentError } from 'commander';

export type PaginationCmdOpts = {
  all?: boolean;
  maxPages?: string;
  cursor?: string;
  delay?: string;
};

const INTEGER_REGEX = /^\d+$/;

// Number.parseInt would read "2abc" as 2 and "1e3" as 1.
function parseInteger(raw: string): number {
  return INTEGER_REGEX.test(raw.trim()) ? Number(raw) : Number.NaN;
}

/** Commander parser for options that hold a positive integer. */
export function positiveIntOption(value: string): number {
  const parsed = parseInteger(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new InvalidArgumentError('Expected a positive integer.');
  }
  return parsed;
}

/** Commander parser for options that hold zero or a positive integer. */
export function nonNegativeIntOption(value: string): number {
  const parsed = parseInteger(value);
  if (!Number.isSafeInteger(parsed)) {
    throw new InvalidArgumentError('Expected a non-negative integer.');
  }
  return parsed;
}

export function parsePositiveIntFlag(
  raw: string | undefined,
  flagName: string,
): { ok: true; value: number | undefined } | { ok: false; error: string } {
  if (raw === undefined) {
    return { ok: true, value: undefined };
  }
  const value = parseInteger(raw);
  if (!Number.isSafeInteger(value) || value <= 0) {
    return { ok: false, error: `Invalid ${flagName}. Expected a positive integer.` };
  }
  return { ok: true, value };
}

export function parseNonNegativeIntFlag(
  raw: string | undefined,
  flagName: string,
  defaultValue: number,
): { ok: true; value: number } | { ok: false; error: string } {
  const value = raw === undefined ? defaultValue : parseInteger(raw);
  if (!Number.isSafeInteger(value) || value < 0) {
    return { ok: false, error: `Invalid ${flagName}. Expected a non-negative integer.` };
  }
  return { ok: true, value };
}

export function parsePaginationFlags(
  cmdOpts: PaginationCmdOpts,
  opts?: {
    maxPagesImpliesPagination?: boolean;
    defaultDelayMs?: number;
    includeDelay?: boolean;
  },
):
  | {
      ok: true;
      usePagination: boolean;
      maxPages?: number;
      cursor?: string;
      pageDelayMs?: number;
    }
  | { ok: false; error: string } {
  const maxPagesImpliesPagination = opts?.maxPagesImpliesPagination ?? false;
  const includeDelay = opts?.includeDelay ?? false;
  const defaultDelayMs = opts?.defaultDelayMs ?? 1000;

  const maxPages = parsePositiveIntFlag(cmdOpts.maxPages, '--max-pages');
  if (!maxPages.ok) {
    return maxPages;
  }

  const usePagination = Boolean(
    cmdOpts.all || cmdOpts.cursor || (maxPagesImpliesPagination && maxPages.value !== undefined),
  );

  let pageDelayMs: number | undefined;
  if (includeDelay) {
    const delay = parseNonNegativeIntFlag(cmdOpts.delay, '--delay', defaultDelayMs);
    if (!delay.ok) {
      return delay;
    }
    pageDelayMs = delay.value;
  }

  return {
    ok: true,
    usePagination,
    maxPages: maxPages.value,
    cursor: cmdOpts.cursor,
    pageDelayMs,
  };
}

/** `--cursor` alone resumes for another `--count` tweets; `--all` and `--max-pages` lift the count limit. */
export function resolveTweetLimit(cmdOpts: { all?: boolean; maxPages?: string | number; count: number }): number {
  return cmdOpts.all || cmdOpts.maxPages !== undefined ? Number.POSITIVE_INFINITY : cmdOpts.count;
}
