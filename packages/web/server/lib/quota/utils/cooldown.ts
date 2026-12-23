import { createHash } from 'node:crypto';

export type Cooldown = { until: number; retryAt: number | undefined; askedUntil?: number | undefined };

const MAX_CREDENTIALS = 256;
const cooldowns = new Map<string, Cooldown>();
const refusalsInARow = new Map<string, number>();

const remember = <T>(map: Map<string, T>, key: string, value: T) => {
  map.delete(key);
  map.set(key, value);
  if (map.size <= MAX_CREDENTIALS) return;
  const oldest = map.keys().next();
  if (!oldest.done) map.delete(oldest.value);
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH = `(?<month>${MONTHS.join('|')})`;
const DAY_NAME = '(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)';
const LONG_DAY_NAME = '(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)';
const TIME = '(?<hour>\\d{2}):(?<minute>\\d{2}):(?<second>\\d{2})';
const HTTP_DATES = [
  new RegExp(`^${DAY_NAME}, (?<day>\\d{2}) ${MONTH} (?<year>\\d{4}) ${TIME} GMT$`),
  new RegExp(`^${LONG_DAY_NAME}, (?<day>\\d{2})-${MONTH}-(?<shortYear>\\d{2}) ${TIME} GMT$`),
  new RegExp(`^${DAY_NAME} ${MONTH} (?<day>\\d{2}| \\d) ${TIME} (?<year>\\d{4})$`),
];

// external: https://www.rfc-editor.org/rfc/rfc9110#section-5.6.7 reads a two-digit year more than 50 years ahead as the previous century.
const rfc850Year = (twoDigits: number, now: number) => {
  const currentYear = new Date(now).getUTCFullYear();
  const year = currentYear - (currentYear % 100) + twoDigits;
  return year > currentYear + 50 ? year - 100 : year;
};

const httpDate = (value: string, now: number) => {
  const fields = HTTP_DATES.map((pattern) => pattern.exec(value)?.groups).find((groups) => groups !== undefined);
  if (!fields) return undefined;
  const year = fields.year ? Number(fields.year) : rfc850Year(Number(fields.shortYear), now);
  const month = MONTHS.indexOf(fields.month ?? '');
  const [day, hour, minute, second] = [Number(fields.day), Number(fields.hour), Number(fields.minute), Number(fields.second)];
  if (hour > 23 || minute > 59 || second > 60) return undefined;
  const at = Date.UTC(year, month, day, hour, minute, second);
  const date = new Date(at);
  return date.getUTCFullYear() === year && date.getUTCMonth() === month && date.getUTCDate() === day ? at : undefined;
};

const retryAfterAt = (response: Pick<Response, 'headers'>, now: number) => {
  const value = response.headers.get('retry-after');
  if (!value) return undefined;
  if (/^\d+$/.test(value)) {
    const at = new Date(now + Number(value) * 1000).getTime();
    return Number.isFinite(at) ? at : undefined;
  }
  const at = httpDate(value, now);
  return at !== undefined && at > now ? at : undefined;
};

const keyOf = (providerId: string, accessToken: string) =>
  `${providerId}:${createHash('sha256').update(accessToken).digest('hex')}`;

export const activeCooldown = (providerId: string, accessToken: string, now = Date.now()) => {
  const key = keyOf(providerId, accessToken);
  const cooldown = cooldowns.get(key);
  if (cooldown && now < cooldown.until) return cooldown;
  cooldowns.delete(key);
  return null;
};

export const startCooldown = (
  providerId: string,
  accessToken: string,
  response: Pick<Response, 'headers'>,
  { fallbackMs, maxMs = Number.POSITIVE_INFINITY, doublingUpToMs }: { fallbackMs: number; maxMs?: number; doublingUpToMs?: number },
  now = Date.now(),
): Cooldown => {
  const reported = retryAfterAt(response, now);
  const key = keyOf(providerId, accessToken);
  let until = Math.min(reported ?? now + fallbackMs, now + maxMs);
  let asked = reported ?? now;
  if (doublingUpToMs !== undefined) {
    const running = activeCooldown(providerId, accessToken, now);
    const refusals = (refusalsInARow.get(key) ?? 0) + (running ? 0 : 1);
    remember(refusalsInARow, key, Math.max(1, refusals));
    const backoff = now + Math.min(fallbackMs * 2 ** Math.max(0, refusals - 1), doublingUpToMs);
    until = Math.min(Math.max(reported ?? now, running?.until ?? backoff), now + maxMs);
    asked = Math.max(asked, running?.askedUntil ?? now);
  }
  const askedUntil = asked > now ? Math.min(asked, now + maxMs) : undefined;
  const cooldown = { until, retryAt: reported !== undefined && reported > now && until > now ? until : undefined, askedUntil };
  cooldowns.delete(key);
  if (until > now) remember(cooldowns, key, cooldown);
  return cooldown;
};

export const endRefusals = (providerId: string, accessToken: string) => {
  refusalsInARow.delete(keyOf(providerId, accessToken));
};

export const endCooldown = (providerId: string, accessToken: string) => {
  cooldowns.delete(keyOf(providerId, accessToken));
};

export const clearCooldowns = (providerId: string) => {
  for (const map of [cooldowns, refusalsInARow]) {
    for (const key of map.keys()) {
      if (key.startsWith(`${providerId}:`)) map.delete(key);
    }
  }
};
