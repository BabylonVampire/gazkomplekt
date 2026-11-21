import { BadRequestException } from '@nestjs/common';

/** Текущая дата в формате YYYY-MM-DD (по локальному времени сервера). */
export function today(): string {
  return fmt(new Date());
}
export function fmt(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
export function parseDate(s: string): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}
export function addMonths(s: string, months: number): string {
  const d = parseDate(s);
  return fmt(new Date(d.getFullYear(), d.getMonth() + months, d.getDate()));
}
export function addYears(s: string, years: number): string {
  return addMonths(s, years * 12);
}
/** Первое число месяца даты. */
export function monthStart(s: string): string {
  return s.slice(0, 7) + '-01';
}
export const MONTHS = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август',
  'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];
export function monthTitle(period: string): string {
  return `${MONTHS[Number(period.slice(5, 7)) - 1]} ${period.slice(0, 4)}`;
}
export const round2 = (n: number) => Math.round(n * 100) / 100;
export const round3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Проверка входных данных: собирает все ошибки и выдаёт их одним сообщением (HTTP 400).
 * Каждый метод возвращает нормализованное значение (обрезанную строку, число, дату или null).
 */
export class Check {
  private errors: string[] = [];

  fail(message: string) {
    this.errors.push(message);
  }

  text(value: unknown, label: string, max: number, required = false): string | null {
    const s = value == null ? '' : String(value).trim();
    if (!s) {
      if (required) this.fail(`Поле «${label}» обязательно`);
      return null;
    }
    if (s.length > max) this.fail(`Поле «${label}»: не более ${max} символов`);
    return s;
  }

  int(value: unknown, label: string, min: number, max: number, required = true): number | null {
    if (value == null || String(value).trim() === '') {
      if (required) this.fail(`Поле «${label}» обязательно`);
      return null;
    }
    const n = Number(String(value).replace(',', '.'));
    if (!Number.isInteger(n) || n < min || n > max) {
      this.fail(`Поле «${label}»: целое число от ${min} до ${max}`);
      return null;
    }
    return n;
  }

  num(value: unknown, label: string, min: number, max: number, required = true, digits = 2): number | null {
    if (value == null || String(value).trim() === '') {
      if (required) this.fail(`Поле «${label}» обязательно`);
      return null;
    }
    const n = Number(String(value).replace(',', '.'));
    if (!Number.isFinite(n) || n < min || n > max) {
      this.fail(`Поле «${label}»: число от ${min} до ${max}`);
      return null;
    }
    const scaled = n * 10 ** digits;
    if (Math.abs(Math.round(scaled) - scaled) > 1e-6) { // допуск на погрешность двоичной арифметики
      this.fail(`Поле «${label}»: не более ${digits} знаков после запятой`);
      return null;
    }
    return n;
  }

  date(value: unknown, label: string, required = true, notFuture = true): string | null {
    const s = value == null ? '' : String(value).trim();
    if (!s) {
      if (required) this.fail(`Поле «${label}» обязательно`);
      return null;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || fmt(parseDate(s)) !== s) {
      this.fail(`Поле «${label}»: некорректная дата`);
      return null;
    }
    if (notFuture && s > today()) this.fail(`Поле «${label}»: дата не может быть в будущем`);
    return s;
  }

  bool(value: unknown): boolean {
    return value === true || value === 'true' || value === 1 || value === '1';
  }

  /** Бросает 400 со всеми накопленными ошибками. */
  done() {
    if (this.errors.length) throw new BadRequestException(this.errors.join('; '));
  }
}

/** Бросает 400 с одной ошибкой бизнес-правила. */
export function reject(message: string): never {
  throw new BadRequestException(message);
}
