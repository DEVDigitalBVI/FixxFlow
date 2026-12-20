import { isUuid } from '@/lib/ids';

// Keep PostgreSQL microseconds. Date.toISOString() would discard the last three digits.
export function queueCursor(value: unknown) {
  if (typeof value !== 'string' || value.length > 72) return null;
  const parts = value.split('|');
  const [time, id] = parts;
  if (parts.length !== 2 || !isUuid(id)) return null;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|\+00:00)$/.test(time)) return null;
  const date = new Date(time);
  if (
    !Number.isFinite(date.valueOf()) ||
    date.toISOString().slice(0, 19) !== time.slice(0, 19) ||
    time.startsWith('0000')
  )
    return null;
  return { time, id };
}
