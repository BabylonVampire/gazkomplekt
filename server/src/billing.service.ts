import { Injectable, NotFoundException } from '@nestjs/common';
import { addYears, Check, monthStart, monthTitle, reject, round2, round3, today } from './common/check';
import { DatabaseService, Db } from './db/database.service';
import { SettingsService } from './settings.service';

export const METHODS: Record<string, string> = {
  meter: 'по счётчику',
  norm: 'по нормативу (нет счётчика)',
  norm_expired: 'по нормативу (истёк срок поверки)',
};

/**
 * Начисление платы за газ. Каждый месяц ответственный квартиросъёмщик сообщает показания
 * (DateView, Result), система рассчитывает плату за месяц (PayMonth):
 *   1. есть счётчик и срок поверки не истёк → (показания − предыдущие показания) × тариф;
 *   2. счётчика нет                         → проживающих × норматив × тариф;
 *   3. срок поверки истёк                   → как п.2, показания только фиксируются.
 * Тариф сохраняется в начислении, поэтому его изменение не пересчитывает прошлые месяцы.
 * Оплата (через Сбербанк) отмечается датой платежа.
 */
@Injectable()
export class BillingService {
  constructor(private readonly db: DatabaseService, private readonly settings: SettingsService) {}

  list(filters: { period?: string; apartment_id?: string; unpaid?: string }) {
    const where: string[] = [];
    const params: unknown[] = [];
    if (filters.period) {
      params.push(monthStart(filters.period + '-01'));
      where.push(`r.period = $${params.length}`);
    }
    if (filters.apartment_id) {
      params.push(Number(filters.apartment_id));
      where.push(`r.apartment_id = $${params.length}`);
    }
    if (filters.unpaid === 'true') where.push('r.paid_date IS NULL');
    return this.db.query(`
      SELECT r.reading_id, r.apartment_id, a.account, a.last_name || ' ' || a.first_name AS tenant,
             b.address, a.flat, to_char(r.period, 'YYYY-MM') AS period, r.date_view, m.number AS meter, r.result,
             r.consumption, r.method, r.tariff, r.pay_month, r.paid_date,
             r.period = (SELECT MAX(period) FROM readings x WHERE x.apartment_id = r.apartment_id) AS is_last
      FROM readings r
      JOIN apartments a ON a.apartment_id = r.apartment_id
      JOIN buildings b ON b.building_id = a.building_id
      LEFT JOIN meters m ON m.meter_id = r.meter_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY r.period DESC, b.address, a.flat`, params);
  }

  /** Создаёт начисление за месяц даты снятия показаний. */
  async create(dto: Record<string, unknown>, db?: Db) {
    const c = new Check();
    const aptId = c.int(dto.apartment_id, 'Абонент', 1, 2 ** 31 - 1);
    const dateView = c.date(dto.date_view, 'Дата снятия показаний');
    const result = c.num(dto.result, 'Показания счётчика', 0, 9999999, false, 3);
    c.done();
    const run = (db: Db) => this.charge(aptId!, dateView!, result, db);
    return db ? run(db) : this.db.tx(run);
  }

  private async charge(aptId: number, dateView: string, result: number | null, db: Db) {
    // блокируем абонента, чтобы два параллельных ввода не создали два начисления
    const apt = await this.db.one('SELECT * FROM apartments WHERE apartment_id = $1 FOR UPDATE', [aptId], db);
    if (!apt) reject('Абонент не найден');
    if (dateView < apt.date_count) reject(`Дата показаний раньше выдачи абонентской книжки (${apt.date_count})`);

    const period = monthStart(dateView);
    const last = await this.db.one('SELECT period, date_view FROM readings WHERE apartment_id = $1 ORDER BY period DESC LIMIT 1', [aptId], db);
    if (last && last.period === period) reject(`За ${monthTitle(period)} начисление уже есть`);
    if (last && last.period > period) {
      reject(`Последнее начисление — за ${monthTitle(last.period)}; вводить показания за более ранний месяц нельзя`);
    }

    const s = await this.settings.get(db);
    const meter = await this.db.one('SELECT * FROM meters WHERE apartment_id = $1 AND active', [aptId], db);
    let method: string;
    let consumption: number;
    if (!meter) {
      if (result != null) reject('У абонента нет счётчика — начисление производится по нормативу, показания не вводятся');
      method = 'norm';
      consumption = apt.people * s.norm;
    } else {
      if (dateView < meter.when_made) reject(`Дата показаний раньше даты изготовления счётчика (${meter.when_made})`);
      // предыдущие показания — последние зафиксированные по этому счётчику или начальные
      const prevRow = await this.db.one(
        'SELECT result FROM readings WHERE meter_id = $1 AND result IS NOT NULL ORDER BY period DESC LIMIT 1', [meter.meter_id], db);
      const prev = prevRow ? Number(prevRow.result) : Number(meter.start_result);
      if (result != null && result < prev) reject(`Показания ${result} меньше предыдущих (${prev}) — проверьте ввод`);
      const verifiedUntil = addYears(meter.view_number, s.verification_years);
      if (dateView <= verifiedUntil) {
        if (result == null) reject('Введите показания счётчика');
        method = 'meter';
        consumption = round3(result! - prev);
      } else {
        method = 'norm_expired';
        consumption = apt.people * s.norm;
      }
    }
    const payMonth = round2(consumption * s.tariff);
    const row = await this.db.one(`
      INSERT INTO readings (apartment_id, meter_id, period, date_view, result, consumption, method, tariff, pay_month)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING reading_id`,
      [aptId, meter?.meter_id ?? null, period, dateView, result, consumption, method, s.tariff, payMonth], db);
    return {
      reading_id: row!.reading_id, period, method, method_title: METHODS[method], consumption, tariff: s.tariff,
      pay_month: payMonth,
      message: `Начислено за ${monthTitle(period)}: ${consumption} м³ × ${s.tariff} руб. = ${payMonth} руб. (${METHODS[method]})`,
    };
  }

  private async getLastUnpaid(id: number, db: Db, action: string) {
    const r = await this.db.one('SELECT * FROM readings WHERE reading_id = $1 FOR UPDATE', [id], db);
    if (!r) throw new NotFoundException('Начисление не найдено');
    if (r.paid_date) reject(`Начисление уже оплачено (${r.paid_date}) — ${action} нельзя`);
    const last = await this.db.one('SELECT MAX(period) AS p FROM readings WHERE apartment_id = $1', [r.apartment_id], db);
    if (last!.p !== r.period) reject(`${action[0].toUpperCase() + action.slice(1)} можно только последнее начисление абонента — от него зависят следующие месяцы`);
    return r;
  }

  /** Исправление показаний: только последнее неоплаченное начисление, с полным перерасчётом. */
  update(id: number, dto: Record<string, unknown>) {
    return this.db.tx(async (db) => {
      const r = await this.getLastUnpaid(id, db, 'исправлять');
      await this.db.query('DELETE FROM readings WHERE reading_id = $1', [id], db);
      return this.create({ apartment_id: r.apartment_id, ...dto }, db);
    });
  }

  remove(id: number) {
    return this.db.tx(async (db) => {
      await this.getLastUnpaid(id, db, 'удалять');
      await this.db.query('DELETE FROM readings WHERE reading_id = $1', [id], db);
    });
  }

  /** Отметка об оплате через Сбербанк. */
  pay(id: number, dto: Record<string, unknown>, db?: Db) {
    const c = new Check();
    const paidDate = c.date(dto.paid_date || today(), 'Дата оплаты');
    c.done();
    const run = async (db: Db) => {
      const r = await this.db.one('SELECT * FROM readings WHERE reading_id = $1 FOR UPDATE', [id], db);
      if (!r) throw new NotFoundException('Начисление не найдено');
      if (r.paid_date) reject(`Начисление уже оплачено ${r.paid_date}`);
      if (paidDate! < r.date_view) reject(`Дата оплаты раньше даты снятия показаний (${r.date_view})`);
      await this.db.query('UPDATE readings SET paid_date = $2 WHERE reading_id = $1', [id, paidDate], db);
    };
    return db ? run(db) : this.db.tx(run);
  }

  /** Отмена ошибочно отмеченной оплаты. */
  async unpay(id: number) {
    const r = await this.db.one('UPDATE readings SET paid_date = NULL WHERE reading_id = $1 RETURNING reading_id', [id]);
    if (!r) throw new NotFoundException('Начисление не найдено');
  }
}
