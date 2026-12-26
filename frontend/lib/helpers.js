import { localeForLang } from './dates';

export function toIsoOrNull(localValue) {
  if (!localValue) return null;
  // datetime-local inputs return "YYYY-MM-DDTHH:mm" in local time.
  // Send as-is without UTC conversion - the backend stores naive local time.
  const s = String(localValue);
  // Already has seconds or Z? Return as-is.
  if (s.length > 16) return s;
  // Add seconds for consistency
  return s + ':00';
}

/**
 * Parse a local wall-clock datetime from the API.
 *
 * Calendar events and other user-entered date/time fields intentionally store
 * naive local time, so strings without a timezone must stay local here.
 */
export function parseDate(value) {
  if (!value) return null;
  return new Date(String(value));
}

const NAIVE_API_DATETIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?$/;
const EXPLICIT_TIMEZONE_RE = /(?:Z|[+-]\d{2}:?\d{2})$/i;

/**
 * Parse a server-generated instant from the API.
 *
 * Some backend/database timestamps are serialized as UTC-naive strings, for
 * example "2026-04-30T14:35:00". Browsers interpret those as local time, which
 * shifts activity/audit/notification metadata by the local UTC offset. Treat
 * only full date-time strings without an explicit timezone as UTC instants.
 * Date-only and local wall-clock fields should continue to use parseDate().
 */
export function parseServerInstant(value) {
  if (!value) return null;
  const s = String(value).trim();
  if (!s) return null;
  const normalized = NAIVE_API_DATETIME_RE.test(s) && !EXPLICIT_TIMEZONE_RE.test(s) ? `${s}Z` : s;
  return new Date(normalized);
}

export function prettyDate(value, lang = 'en', timeFormat = '24h') {
  if (!value) return '-';
  const d = parseDate(value);
  return d.toLocaleString(localeForLang(lang), {
    weekday: 'short', day: '2-digit', month: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: timeFormat === '12h',
  });
}

export function prettyDateOnly(value, lang = 'en') {
  if (!value) return '-';
  const d = parseDate(value);
  return d.toLocaleDateString(lang || 'en', {
    weekday: 'short', day: '2-digit', month: '2-digit',
  });
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export async function copyTextToClipboard(value) {
  const write = typeof navigator !== 'undefined' ? navigator?.clipboard?.writeText : null;
  if (typeof write !== 'function') return false;
  try {
    await write.call(navigator.clipboard, value);
    return true;
  } catch {
    return false;
  }
}

// "vor 5 Min.", "5 min. ago", "il y a 2 j" — in the reader's language.
export function serverTimeAgo(dateStr, lang) {
  const date = parseServerInstant(dateStr);
  if (!date || Number.isNaN(date.getTime())) return '';
  const diff = Math.max(0, Math.floor((Date.now() - date) / 1000));
  const format = new Intl.RelativeTimeFormat(lang === 'en' ? 'en-US' : (lang || 'en-US'), { numeric: 'auto', style: 'short' });
  if (diff < 60) return format.format(0, 'second');
  if (diff < 3600) return format.format(-Math.floor(diff / 60), 'minute');
  if (diff < 86400) return format.format(-Math.floor(diff / 3600), 'hour');
  return format.format(-Math.floor(diff / 86400), 'day');
}

export const timeAgo = serverTimeAgo;

export function showFormError(element) {
  element?.scrollIntoView?.({ block: 'nearest' });
}

export function errorText(detail, fallback, messages) {
  if (!detail) return fallback;
  if (typeof detail === 'string') return detail;
  if (typeof detail === 'object' && detail.code && messages) {
    let msg = messages[`error.${detail.code}`];
    if (msg) {
      if (detail.params) {
        for (const [k, v] of Object.entries(detail.params)) {
          msg = msg.replace(`{${k}}`, v);
        }
      }
      return msg;
    }
    if (detail.message) return detail.message;
  }
  const first = Array.isArray(detail) ? detail[0] : null;
  if (first && messages) {
    const field = first.loc?.at(-1);
    const key = messages[`error.${first.type}`]
      ? `error.${first.type}`
      : field === 'email' && first.type === 'value_error'
        ? 'error.INVALID_EMAIL'
        : (field === 'password' || field === 'new_password') && first.type === 'string_too_long'
          ? 'error.PASSWORD_TOO_LONG'
          : '';
    if (key && messages[key]) return messages[key];
  }
  if (first?.msg) return first.msg;
  if (typeof detail === 'object' && detail.msg) return detail.msg;
  if (typeof detail === 'object' && detail.message) return detail.message;
  try { return JSON.stringify(detail); } catch { return fallback; }
}

// The form field a failed account request is about, so the form can mark it aria-invalid.
export function errorField(detail) {
  if (detail?.code === 'EMAIL_ALREADY_EXISTS') return 'email';
  if (detail?.code === 'OLD_PASSWORD_INCORRECT') return 'old_password';
  if (Array.isArray(detail)) return detail[0]?.loc?.at(-1) || '';
  return '';
}

// The backend rule for new passwords (NewPassword in schemas.py): at least 12 characters of any kind,
// counted like Python counts them, so an emoji counts once.
export function meetsPasswordRule(value) {
  return [...value].length >= 12;
}

// Enter and arrow keys confirm or pick IME candidates while composing; keyCode 229
// catches Safari, which reports the confirming keydown after composition ended.
export function isImeComposing(event) {
  return Boolean((event.nativeEvent || event).isComposing) || event.keyCode === 229;
}
