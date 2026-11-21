import { Injectable } from '@nestjs/common';
import { Check } from './common/check';
import { DatabaseService, Db } from './db/database.service';

export interface Settings {
  tariff: number;             // руб. за 1 м³
  norm: number;               // м³ на 1 человека в месяц
  verification_years: number; // межповерочный интервал счётчика
}

@Injectable()
export class SettingsService {
  constructor(private readonly db: DatabaseService) {}

  async get(db?: Db): Promise<Settings> {
    const rows = await this.db.query('SELECT key, value FROM settings', [], db);
    return Object.fromEntries(rows.map((r) => [r.key, r.value])) as unknown as Settings;
  }

  list() {
    return this.db.query('SELECT key, value, title FROM settings ORDER BY key DESC');
  }

  /** Новый тариф действует только для новых начислений: в readings тариф хранится на момент расчёта. */
  async update(dto: Record<string, unknown>) {
    const c = new Check();
    const tariff = c.num(dto.tariff, 'Тариф за 1 м³', 0.01, 1000);
    const norm = c.num(dto.norm, 'Норматив на человека', 0.001, 1000, true, 3);
    const years = c.int(dto.verification_years, 'Межповерочный интервал', 1, 30);
    c.done();
    await this.db.tx(async (db) => {
      for (const [key, value] of [['tariff', tariff], ['norm', norm], ['verification_years', years]] as const) {
        await this.db.query('UPDATE settings SET value = $2 WHERE key = $1', [key, value], db);
      }
    });
    return this.list();
  }
}
