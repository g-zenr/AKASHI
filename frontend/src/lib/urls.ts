export type SafeUrlResult = { url: string; host: string } | { error: string };

/** Only http(s) bookmarks are allowed. Other schemes are never rendered as links. */
export function validateSafeUrl(input: string): SafeUrlResult {
  const raw = input.trim();
  if (!raw) return { error: 'Enter a URL.' };
  if (raw.length > 2048) return { error: 'That URL is too long.' };
  if (/\s/.test(raw)) return { error: 'URLs cannot contain spaces.' };
  if (raw.startsWith('//')) return { error: 'Enter a full URL starting with https://.' };
  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(raw);
  const candidate = hasScheme ? raw : `https://${raw}`;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return { error: 'Enter a valid URL, for example https://example.com/article.' };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { error: 'Only http:// and https:// links can be saved.' };
  }
  if (!parsed.hostname) return { error: 'Enter a valid URL with a host name.' };
  if (parsed.username || parsed.password) {
    return { error: 'URLs with embedded credentials cannot be saved.' };
  }
  return { url: parsed.href, host: parsed.hostname };
}

export function isSafeUrl(input: string): boolean {
  return 'error' in validateSafeUrl(input) ? false : true;
}

/** Normal form used only to warn about likely duplicates. */
export function normalizeUrlForDuplicate(input: string): string {
  const result = validateSafeUrl(input);
  if ('error' in result) return input.trim().toLowerCase();
  const u = new URL(result.url);
  const path = u.pathname.length > 1 && u.pathname.endsWith('/') ? u.pathname.slice(0, -1) : u.pathname;
  return `${u.protocol}//${u.host.toLowerCase()}${path}${u.search}`;
}

export function urlHost(input: string): string {
  const result = validateSafeUrl(input);
  return 'error' in result ? '' : result.host;
}
