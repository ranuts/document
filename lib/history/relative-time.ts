import { formatRelative } from 'ranuts/utils';

/** A short "5 minutes ago", for the history list's timestamps. */
export function formatRelativeTime(timestamp: number, now = Date.now()): string {
  return formatRelative(timestamp, {
    now,
    locale: document.documentElement.lang || undefined,
  });
}
