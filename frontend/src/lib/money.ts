const EXPONENTS: Record<string, number> = {
  JPY: 0,
  KRW: 0,
  VND: 0,
  CLP: 0,
  ISK: 0,
  KWD: 3,
  BHD: 3,
  OMR: 3,
  JOD: 3,
  TND: 3,
  LYD: 3,
  IQD: 3,
};

export function currencyExponent(currency: string): number {
  const code = (currency || 'PHP').toUpperCase();
  return EXPONENTS[code] ?? 2;
}

export type ParseAmountResult = { minor: number } | { error: string };

/**
 * Parse a user-typed decimal amount into integer minor units using string
 * arithmetic only — no floating point is ever involved.
 */
export function parseAmountToMinor(text: string, currency: string): ParseAmountResult {
  const raw = text.trim();
  if (!raw) return { error: 'Enter an amount.' };
  if (raw.startsWith('-')) return { error: 'Enter a positive amount and choose income or expense.' };
  const body = raw.startsWith('+') ? raw.slice(1) : raw;
  if (/[eE]/.test(body)) return { error: 'Enter the amount as a plain number, for example 1250.50.' };
  const grouped = /^\d{1,3}(,\d{3})*(\.\d+)?$/;
  const plain = /^\d+(\.\d+)?$/;
  if (!grouped.test(body) && !plain.test(body)) {
    return { error: 'Enter the amount as a plain number, for example 1,250.50.' };
  }
  const noCommas = body.replace(/,/g, '');
  const dot = noCommas.indexOf('.');
  const whole = dot === -1 ? noCommas : noCommas.slice(0, dot);
  const frac = dot === -1 ? '' : noCommas.slice(dot + 1);
  const exp = currencyExponent(currency);
  if (frac.length > exp) {
    return {
      error:
        exp === 0
          ? `${(currency || 'PHP').toUpperCase()} amounts have no decimal places.`
          : `${(currency || 'PHP').toUpperCase()} amounts allow at most ${exp} decimal place${exp === 1 ? '' : 's'}.`,
    };
  }
  const padded = (frac + '0'.repeat(exp)).slice(0, exp);
  const scaled = BigInt(whole) * 10n ** BigInt(exp) + (padded ? BigInt(padded) : 0n);
  if (scaled > BigInt(Number.MAX_SAFE_INTEGER)) {
    return { error: 'That amount is too large.' };
  }
  return { minor: Number(scaled) };
}

function groupThousands(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

import { normalizeLocale, resolveLocale } from './locale';

/**
 * Canonical decimal string for editing/CSV. Pass a locale only for display:
 * grouping, decimal separator and digits then follow that locale.
 */
export function minorToDecimalString(minor: number, currency: string, locale?: string): string {
  if (!Number.isInteger(minor)) return String(minor);
  const exp = currencyExponent(currency);
  const sign = minor < 0 ? '-' : '';
  const digits = String(Math.abs(minor));
  let whole = digits;
  let frac = '';
  if (exp > 0) {
    const padded = digits.padStart(exp + 1, '0');
    whole = padded.slice(0, -exp);
    frac = padded.slice(-exp);
  }
  const loc = locale != null ? normalizeLocale(locale) : undefined;
  if (loc && whole.length <= 15) {
    try {
      const wholeFormatted = new Intl.NumberFormat(loc, {
        minimumFractionDigits: 0,
        maximumFractionDigits: 0,
      }).format(Number(whole));
      if (exp === 0) return `${sign}${wholeFormatted}`;
      const sep =
        new Intl.NumberFormat(loc, { minimumFractionDigits: 1, maximumFractionDigits: 1 })
          .formatToParts(1.5)
          .find((p) => p.type === 'decimal')?.value ?? '.';
      const digitFmt = new Intl.NumberFormat(loc, { minimumFractionDigits: 0, maximumFractionDigits: 0 });
      const fracFormatted = frac.split('').map((ch) => digitFmt.format(Number(ch))).join('');
      return `${sign}${wholeFormatted}${sep}${fracFormatted}`;
    } catch {
      /* fall through to the canonical form */
    }
  }
  return exp === 0 ? `${sign}${groupThousands(whole)}` : `${sign}${groupThousands(whole)}.${frac}`;
}

export function formatMinor(minor: number, currency: string, locale?: string): string {
  const code = (currency || 'PHP').toUpperCase();
  return `${minorToDecimalString(minor, code, resolveLocale(locale))} ${code}`;
}
