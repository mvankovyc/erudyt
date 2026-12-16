import { isSafeHttpsUrl } from '../src/contract/schema';

/** HTTP status of a link, or undefined if the site cannot be reached. */
export type LinkCheck = (url: string) => Promise<number | undefined>;

export const bareUrl = (url: string) => url.replace(/[?#].*$/, '').replace(/\/$/, '');

export function withoutTracking(text: string): string {
  if (!URL.canParse(text)) return text;
  const url = new URL(text);
  const tags = [...url.searchParams.keys()].filter((key) => /^(utm_|trk$)/.test(key));
  if (tags.length === 0) return text;
  for (const tag of tags) url.searchParams.delete(tag);
  return url.href;
}

/** `consulted` holds the bare addresses of pages that the web search really opened or found. */
export async function linkWorks(
  url: string,
  checkLink: LinkCheck,
  consulted: ReadonlySet<string>,
): Promise<boolean> {
  if (!isSafeHttpsUrl(url)) return false;
  const status = await checkLink(url);
  if (status !== undefined && status < 400) return true;
  // Many museums block scripts. Such a page counts only if the search really opened it.
  const blocked = status === undefined || [401, 403, 429].includes(status) || status >= 500;
  return blocked && consulted.has(bareUrl(url));
}
