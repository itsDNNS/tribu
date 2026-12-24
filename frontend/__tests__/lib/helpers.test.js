import { toIsoOrNull, prettyDate, parseDate, parseServerInstant, serverTimeAgo, errorText, copyTextToClipboard, errorField, meetsPasswordRule, isImeComposing } from '../../lib/helpers';
import { buildMessages } from '../../lib/i18n';

describe('toIsoOrNull', () => {
  it('returns null for falsy values', () => {
    expect(toIsoOrNull('')).toBeNull();
    expect(toIsoOrNull(null)).toBeNull();
    expect(toIsoOrNull(undefined)).toBeNull();
  });

  it('returns ISO string for valid date', () => {
    const result = toIsoOrNull('2026-03-15T10:00');
    expect(result).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
  });
});

describe('server timestamp helpers', () => {
  it('treats UTC-naive API datetimes as UTC instants', () => {
    expect(parseServerInstant('2026-04-30T14:35:00').toISOString()).toBe('2026-04-30T14:35:00.000Z');
  });

  it('preserves explicit timezone offsets from API datetimes', () => {
    expect(parseServerInstant('2026-04-30T16:35:00+02:00').toISOString()).toBe('2026-04-30T14:35:00.000Z');
  });

  it('leaves local wall-clock datetimes to parseDate', () => {
    const local = parseDate('2026-04-30T14:35:00');
    expect(local.getHours()).toBe(14);
    expect(local.getMinutes()).toBe(35);
  });

  it('does not treat date-only values as UTC-naive date-times', () => {
    expect(parseServerInstant('2026-04-30').toISOString()).toBe('2026-04-30T00:00:00.000Z');
  });

  it('uses UTC-aware parsing for relative server timestamps', () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-04-30T14:40:00Z'));
    expect(serverTimeAgo('2026-04-30T14:35:00', 'en')).toBe('5 min. ago');
    expect(serverTimeAgo('2026-04-30T14:35:00', 'de')).toBe('vor 5 Min.');
    // Every language, not just English and German.
    expect(serverTimeAgo('2026-04-29T14:35:00', 'fr')).toBe('hier');
    jest.useRealTimers();
  });
});

describe('prettyDate', () => {
  it('returns dash for falsy values', () => {
    expect(prettyDate('')).toBe('-');
    expect(prettyDate(null)).toBe('-');
  });

  it('formats date in de-DE locale', () => {
    const result = prettyDate('2026-03-15T10:30:00Z');
    expect(typeof result).toBe('string');
    expect(result.length).toBeGreaterThan(3);
  });

  it.each([
    ['de', 'So., 15.03.'],
    ['fr', 'dim. 15/03'],
    ['en', 'Sun, 03/15'],
  ])('writes the date as %s readers do', (lang, expected) => {
    expect(prettyDate('2026-03-15T10:30:00', lang)).toContain(expected);
  });
});

describe('errorText', () => {
  it('returns fallback when detail is falsy', () => {
    expect(errorText(null, 'fallback')).toBe('fallback');
    expect(errorText(undefined, 'fallback')).toBe('fallback');
  });

  it('returns string detail directly', () => {
    expect(errorText('some error', 'fallback')).toBe('some error');
  });

  it('extracts msg from array', () => {
    expect(errorText([{ msg: 'field error' }], 'fallback')).toBe('field error');
  });

  it('translates a typed validation error', () => {
    expect(errorText([{ type: 'INVALID_LOGIN_NAME', msg: 'raw' }], 'fallback', { 'error.INVALID_LOGIN_NAME': 'translated' })).toBe('translated');
  });

  it.each([
    [{ type: 'value_error', loc: ['body', 'email'], msg: 'value is not a valid email address: example.test is reserved' }, 'Bitte gib eine gültige E-Mail-Adresse ein', 'email'],
    [{ type: 'string_too_long', loc: ['body', 'password'], msg: 'Too long' }, 'Das Passwort darf höchstens 128 Zeichen lang sein', 'password'],
    [{ type: 'string_too_long', loc: ['body', 'new_password'], msg: 'Too long' }, 'Das Passwort darf höchstens 128 Zeichen lang sein', 'new_password'],
    [{ type: 'INVALID_LOGIN_NAME', loc: ['body', 'email'], msg: 'raw' }, null, 'email'],
    [{ type: 'value_error', loc: ['body', 'title'], msg: 'Invalid title' }, 'Invalid title', 'title'],
    [{ type: 'string_too_short', loc: ['body', 'password'], msg: 'Too short' }, 'Too short', 'password'],
  ])('maps Pydantic validation error %j', (item, expected, expectedField) => {
    const de = buildMessages('de');
    expect(errorText([item], 'fallback', de)).toBe(expected ?? de['error.INVALID_LOGIN_NAME']);
    expect(errorField([item])).toBe(expectedField);
  });

  it('extracts msg from object', () => {
    expect(errorText({ msg: 'obj error' }, 'fallback')).toBe('obj error');
  });

  it('stringifies unknown objects', () => {
    expect(errorText({ code: 42 }, 'fallback')).toBe('{"code":42}');
  });

  it('returns localized message for structured error with matching code', () => {
    const messages = { 'error.MEMBER_NOT_FOUND': 'Member not found' };
    const detail = { code: 'MEMBER_NOT_FOUND', message: 'Mitglied nicht gefunden' };
    expect(errorText(detail, 'fallback', messages)).toBe('Member not found');
  });

  it('interpolates params in localized message', () => {
    const messages = { 'error.INVALID_STATUS': 'Invalid status: {status}' };
    const detail = { code: 'INVALID_STATUS', message: 'Invalid status: foo', params: { status: 'foo' } };
    expect(errorText(detail, 'fallback', messages)).toBe('Invalid status: foo');
  });

  it('falls back to detail.message when code not in messages', () => {
    const messages = {};
    const detail = { code: 'UNKNOWN_CODE', message: 'Some error' };
    expect(errorText(detail, 'fallback', messages)).toBe('Some error');
  });

  it('falls back to detail.message when no messages dict provided', () => {
    const detail = { code: 'MEMBER_NOT_FOUND', message: 'Member not found' };
    expect(errorText(detail, 'fallback')).toBe('Member not found');
  });

  it('returns message from object without code', () => {
    expect(errorText({ message: 'plain error' }, 'fallback')).toBe('plain error');
  });

  it('backward compat: 2-arg call still works', () => {
    expect(errorText('direct string', 'fallback')).toBe('direct string');
    expect(errorText(null, 'fallback')).toBe('fallback');
  });
});

describe('copyTextToClipboard', () => {
  afterEach(() => {
    delete global.navigator;
    jest.restoreAllMocks();
  });

  it('returns false when clipboard API is unavailable', async () => {
    await expect(copyTextToClipboard('abc')).resolves.toBe(false);
  });

  it('writes text through navigator.clipboard when available', async () => {
    const writeText = jest.fn().mockResolvedValue(undefined);
    global.navigator = { clipboard: { writeText } };
    await expect(copyTextToClipboard('abc')).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith('abc');
  });

  it('returns false when clipboard write rejects', async () => {
    const writeText = jest.fn().mockRejectedValue(new Error('nope'));
    global.navigator = { clipboard: { writeText } };
    await expect(copyTextToClipboard('abc')).resolves.toBe(false);
  });
});

describe('errorField', () => {
  it('maps account errors to the field they are about', () => {
    expect(errorField({ code: 'EMAIL_ALREADY_EXISTS' })).toBe('email');
    expect(errorField({ code: 'OLD_PASSWORD_INCORRECT' })).toBe('old_password');
    expect(errorField([{ loc: ['body', 'new_password'], msg: 'Value error' }])).toBe('new_password');
  });

  it('returns nothing for errors without a field', () => {
    expect(errorField({ code: 'INVALID_CREDENTIALS' })).toBe('');
    expect(errorField('Network error')).toBe('');
    expect(errorField(undefined)).toBe('');
  });
});

describe('meetsPasswordRule', () => {
  it('needs 12 characters like the backend, nothing else', () => {
    expect(meetsPasswordRule('correct horse')).toBe(true);
    expect(meetsPasswordRule('Secure1Pass')).toBe(false);
    expect(meetsPasswordRule('🐎🐎🐎🐎🐎🐎🐎🐎🐎🐎🐎🐎')).toBe(true);
    expect(meetsPasswordRule('🐎🐎🐎🐎🐎🐎')).toBe(false);
  });
});

describe('isImeComposing', () => {
  it('detects composition on React and native keyboard events', () => {
    expect(isImeComposing({ nativeEvent: { isComposing: true }, keyCode: 13 })).toBe(true);
    expect(isImeComposing({ nativeEvent: { isComposing: false }, keyCode: 229 })).toBe(true);
    expect(isImeComposing({ isComposing: true, keyCode: 13 })).toBe(true);
    expect(isImeComposing({ nativeEvent: { isComposing: false }, keyCode: 13 })).toBe(false);
  });
});
