import { Injectable, NotFoundException } from '@nestjs/common';
import { Check, reject } from './common/check';
import { DatabaseService, Db } from './db/database.service';
import { RefsService } from './refs.service';

/**
 * Абоненты (квартиры) и их счётчики. Счётчик редактируется вместе с абонентом:
 *  - номер не указан            → счётчика нет (действующий снимается), начисление по нормативу;
 *  - номер совпадает с текущим  → обновляются данные счётчика (например, новая дата поверки);
 *  - номер другой               → замена: старый счётчик архивируется, ставится новый.
 */
@Injectable()
export class ApartmentsService {
  constructor(private readonly db: DatabaseService, private readonly refs: RefsService) {}

  list(q?: string) {
    const params: unknown[] = [];
    let where = '';
    if (q?.trim()) {
      params.push(`%${q.trim().toLowerCase()}%`);
      where = `WHERE LOWER(a.account || ' ' || a.last_name || ' ' || a.first_name || ' ' || COALESCE(a.patronymic,'') || ' '
                     || b.address || ' ' || COALESCE(m.number,'') COLLATE "und-x-icu") LIKE $1`;
    }
    return this.db.query(`
      SELECT a.apartment_id, a.account, a.last_name, a.first_name, a.patronymic, a.passport, a.phone,
             a.building_id, b.address, a.flat, a.flat_type, a.people, a.date_count, a.stop,
             m.number, m.view_number, c.country AS made_in, m.when_made, m.start_result,
             (m.view_number + make_interval(years => s.value::int))::date AS verify_until,
             COALESCE((SELECT SUM(pay_month) FROM readings r WHERE r.apartment_id = a.apartment_id AND r.paid_date IS NULL), 0) AS debt
      FROM apartments a
      JOIN buildings b ON b.building_id = a.building_id
      LEFT JOIN meters m ON m.apartment_id = a.apartment_id AND m.active
      LEFT JOIN countries c ON c.country_id = m.country_id
      CROSS JOIN (SELECT value FROM settings WHERE key = 'verification_years') s
      ${where}
      ORDER BY b.address, a.flat`, params);
  }

  async get(id: number, db?: Db) {
    const a = await this.db.one('SELECT * FROM apartments WHERE apartment_id = $1', [id], db);
    if (!a) throw new NotFoundException('Абонент не найден');
    return a;
  }

  async save(id: number | null, dto: Record<string, unknown>, db?: Db): Promise<number> {
    const c = new Check();
    const buildingId = c.int(dto.building_id, 'Дом', 1, 2 ** 31 - 1);
    const flat = c.int(dto.flat, 'Номер квартиры', 1, 999);
    const flatType = c.int(dto.flat_type, 'Вид квартиры', 1, 9);
    const people = c.int(dto.people, 'Количество проживающих', 0, 99);
    const lastName = c.text(dto.last_name, 'Фамилия', 20, true);
    const firstName = c.text(dto.first_name, 'Имя', 20, true);
    const patronymic = c.text(dto.patronymic, 'Отчество', 20);
    const passport = c.text(dto.passport, 'Паспорт', 20, true);
    const phone = c.text(dto.phone, 'Телефон', 15);
    const account = c.text(dto.account, 'Номер абонентской книжки', 15, true);
    const dateCount = c.date(dto.date_count, 'Дата выдачи книжки');
    const stop = c.bool(dto.stop);
    if (phone && !/^[\d\s()+-]+$/.test(phone)) c.fail('Телефон: только цифры, пробелы и символы + - ( )');
    if (passport && !/^[\d\s№A-Za-zА-Яа-яЁё-]+$/.test(passport)) c.fail('Паспорт: недопустимые символы');
    // счётчик (необязательно)
    const number = c.text(dto.number, 'Номер счётчика', 10);
    let meter: { viewNumber: string | null; whenMade: string | null; madeIn: string | null; start: number | null } | null = null;
    if (number) {
      meter = {
        viewNumber: c.date(dto.view_number, 'Дата поверки счётчика'),
        whenMade: c.date(dto.when_made, 'Дата изготовления счётчика'),
        madeIn: c.text(dto.made_in, 'Страна изготовления', 15),
        start: c.num(dto.start_result ?? 0, 'Начальные показания', 0, 9999999, true, 3),
      };
      if (meter.whenMade && meter.viewNumber && meter.whenMade > meter.viewNumber) {
        c.fail('Дата поверки не может быть раньше даты изготовления счётчика');
      }
    }
    c.done();

    const run = async (db: Db) => {
      const building = await this.db.one('SELECT flats FROM buildings WHERE building_id = $1', [buildingId], db);
      if (!building) reject('Дом не найден');
      if (flat! > building.flats) reject(`В доме всего ${building.flats} квартир — квартиры №${flat} нет`);
      const dup = await this.db.one(
        `SELECT account, passport, building_id, flat FROM apartments
         WHERE apartment_id <> $1 AND (account = $2 OR passport = $3 OR (building_id = $4 AND flat = $5))`,
        [id ?? 0, account, passport, buildingId, flat], db);
      if (dup) {
        if (dup.account === account) reject(`Абонентская книжка №${account} уже выдана другому абоненту`);
        if (dup.passport === passport) reject(`Абонент с паспортом ${passport} уже зарегистрирован`);
        reject(`Квартира №${flat} в этом доме уже зарегистрирована (книжка №${dup.account})`);
      }
      if (id) {
        await this.get(id, db);
        const first = await this.db.one(
          `SELECT MIN(d) AS d FROM (SELECT MIN(date_view) d FROM readings WHERE apartment_id = $1
                                    UNION ALL SELECT MIN(prophylaxis) FROM inspections WHERE apartment_id = $1) x`, [id], db);
        if (first?.d && dateCount! > first.d) reject(`Дата выдачи книжки не может быть позже первого начисления/осмотра (${first.d})`);
      }
      const values = [buildingId, flat, flatType, people, lastName, firstName, patronymic, passport, phone, account, dateCount, stop];
      let aptId: number;
      if (id) {
        await this.db.query(`UPDATE apartments SET building_id=$1, flat=$2, flat_type=$3, people=$4, last_name=$5, first_name=$6,
                             patronymic=$7, passport=$8, phone=$9, account=$10, date_count=$11, stop=$12 WHERE apartment_id=$13`,
          [...values, id], db);
        aptId = id;
      } else {
        aptId = (await this.db.one(`INSERT INTO apartments (building_id, flat, flat_type, people, last_name, first_name, patronymic,
                                    passport, phone, account, date_count, stop) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
                                    RETURNING apartment_id`, values, db))!.apartment_id;
      }
      await this.saveMeter(aptId, number, meter, db);
      return aptId;
    };
    return db ? run(db) : this.db.tx(run);
  }

  private async saveMeter(aptId: number, number: string | null,
    m: { viewNumber: string | null; whenMade: string | null; madeIn: string | null; start: number | null } | null, db: Db) {
    const current = await this.db.one('SELECT * FROM meters WHERE apartment_id = $1 AND active', [aptId], db);
    if (!number) {
      if (current) await this.db.query('UPDATE meters SET active = FALSE WHERE meter_id = $1', [current.meter_id], db);
      return;
    }
    const countryId = await this.refs.idOf('countries', m!.madeIn, db);
    if (current && current.number === number) {
      const used = await this.db.one('SELECT MIN(date_view) AS d FROM readings WHERE meter_id = $1', [current.meter_id], db);
      if (used?.d) {
        if (Number(current.start_result) !== m!.start) reject('Начальные показания нельзя менять: по счётчику уже есть начисления');
        if (m!.whenMade! > used.d) reject(`Дата изготовления не может быть позже первого показания (${used.d})`);
      }
      await this.db.query('UPDATE meters SET view_number=$2, when_made=$3, country_id=$4, start_result=$5 WHERE meter_id=$1',
        [current.meter_id, m!.viewNumber, m!.whenMade, countryId, m!.start], db);
      return;
    }
    if (await this.db.one('SELECT 1 FROM meters WHERE number = $1', [number], db)) {
      reject(`Счётчик №${number} уже зарегистрирован (номер должен быть уникальным)`);
    }
    if (current) await this.db.query('UPDATE meters SET active = FALSE WHERE meter_id = $1', [current.meter_id], db);
    await this.db.query(`INSERT INTO meters (apartment_id, number, view_number, country_id, when_made, start_result)
                         VALUES ($1,$2,$3,$4,$5,$6)`, [aptId, number, m!.viewNumber, countryId, m!.whenMade, m!.start], db);
  }

  async remove(id: number) {
    await this.get(id);
    const used = await this.db.one(`SELECT (SELECT COUNT(*) FROM readings WHERE apartment_id = $1) AS r,
                                           (SELECT COUNT(*) FROM inspections WHERE apartment_id = $1) AS i`, [id]);
    if (used!.r || used!.i) {
      reject(`По абоненту есть начисления (${used!.r}) и осмотры (${used!.i}) — удалять историю расчётов нельзя`);
    }
    await this.db.query('DELETE FROM apartments WHERE apartment_id = $1', [id]); // счётчики удаляются каскадно
  }
}
