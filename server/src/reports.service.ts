import { Injectable } from '@nestjs/common';
import { addMonths, Check, monthStart, reject, today } from './common/check';
import { DatabaseService } from './db/database.service';

const lastMonth = () => addMonths(monthStart(today()), -1).slice(0, 7);
const currentQuarter = () => `${today().slice(0, 4)}-Q${Math.floor((Number(today().slice(5, 7)) - 1) / 3) + 1}`;

function periodParam(p: string | undefined): string {
  const v = p || lastMonth();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(v)) reject('Месяц укажите в формате ГГГГ-ММ');
  return v + '-01';
}
function quarterParam(q: string | undefined): { from: string; to: string } {
  const v = q || currentQuarter();
  const m = /^(\d{4})-Q([1-4])$/.exec(v);
  if (!m) reject('Квартал укажите в формате ГГГГ-Qn, например 2026-Q4');
  const from = `${m[1]}-${String((Number(m[2]) - 1) * 3 + 1).padStart(2, '0')}-01`;
  return { from, to: addMonths(from, 3) };
}

const TENANT = `a.account, a.last_name || ' ' || a.first_name || COALESCE(' ' || a.patronymic, '') AS tenant, a.phone, b.address, a.flat`;

@Injectable()
export class ReportsService {
  constructor(private readonly db: DatabaseService) {}

  /** Описание отчётов для интерфейса: параметры и значения по умолчанию. */
  catalog() {
    return [
      { id: 'debtors', title: 'Должники по оплате газа', params: [] },
      { id: 'missing', title: 'Не сданы показания за месяц', params: [{ key: 'period', label: 'Месяц', type: 'month', value: lastMonth() }] },
      { id: 'statement', title: 'Ведомость начислений за месяц', params: [{ key: 'period', label: 'Месяц', type: 'month', value: lastMonth() }] },
      { id: 'meters', title: 'Поверка счётчиков: просрочена или истекает', params: [{ key: 'days', label: 'Истекает в ближайшие, дней', type: 'number', value: '90' }] },
      { id: 'inspection_plan', title: 'Квартиры без профилактического осмотра в квартале', params: [{ key: 'quarter', label: 'Квартал', type: 'text', value: currentQuarter() }] },
      { id: 'inspectors', title: 'Работа инспекторов и оплата устранения дефектов', params: [
        { key: 'from', label: 'С', type: 'date', value: `${today().slice(0, 4)}-01-01` }, { key: 'to', label: 'По', type: 'date', value: today() }] },
      { id: 'districts', title: 'Сводка по районам за месяц', params: [{ key: 'period', label: 'Месяц', type: 'month', value: lastMonth() }] },
    ];
  }

  run(id: string, p: Record<string, string>) {
    switch (id) {
      case 'debtors': return this.debtors();
      case 'missing': return this.missing(periodParam(p.period));
      case 'statement': return this.statement(periodParam(p.period));
      case 'meters': return this.meters(p.days);
      case 'inspection_plan': return this.inspectionPlan(quarterParam(p.quarter));
      case 'inspectors': return this.inspectors(p.from, p.to);
      case 'districts': return this.districts(periodParam(p.period));
      default: reject('Неизвестный отчёт');
    }
  }

  /** Абоненты с неоплаченными начислениями: сумма долга и самый старый неоплаченный месяц. */
  debtors() {
    return this.db.query(`
      SELECT ${TENANT}, COUNT(*) AS months, to_char(MIN(r.period), 'YYYY-MM') AS since, SUM(r.pay_month) AS debt
      FROM readings r JOIN apartments a USING (apartment_id) JOIN buildings b USING (building_id)
      WHERE r.paid_date IS NULL
      GROUP BY a.apartment_id, b.address ORDER BY debt DESC`);
  }

  /** Абоненты, по которым за месяц нет начисления (книжка выдана до конца месяца). */
  missing(period: string) {
    return this.db.query(`
      SELECT ${TENANT}, m.number AS meter,
             (SELECT to_char(MAX(period), 'YYYY-MM') FROM readings x WHERE x.apartment_id = a.apartment_id) AS last_period
      FROM apartments a JOIN buildings b USING (building_id)
      LEFT JOIN meters m ON m.apartment_id = a.apartment_id AND m.active
      WHERE a.date_count < ($1::date + INTERVAL '1 month')
        AND NOT EXISTS (SELECT 1 FROM readings r WHERE r.apartment_id = a.apartment_id AND r.period = $1::date)
      ORDER BY b.address, a.flat`, [period]);
  }

  statement(period: string) {
    return this.db.query(`
      SELECT ${TENANT}, a.people, m.number AS meter, r.date_view, r.result, r.consumption,
             CASE r.method WHEN 'meter' THEN 'счётчик' WHEN 'norm' THEN 'норматив' ELSE 'норматив (поверка)' END AS method,
             r.tariff, r.pay_month, r.paid_date
      FROM readings r JOIN apartments a USING (apartment_id) JOIN buildings b USING (building_id)
      LEFT JOIN meters m ON m.meter_id = r.meter_id
      WHERE r.period = $1 ORDER BY b.address, a.flat`, [period]);
  }

  /** Действующие счётчики, срок поверки которых истёк или истекает в ближайшие N дней. */
  meters(daysRaw?: string) {
    const c = new Check();
    const days = c.int(daysRaw || 90, 'Дней', 0, 3650);
    c.done();
    return this.db.query(`
      SELECT ${TENANT}, m.number, co.country AS made_in, m.when_made, m.view_number, x.until AS verify_until,
             CASE WHEN x.until < CURRENT_DATE THEN 'просрочена' ELSE 'истекает' END AS status,
             x.until - CURRENT_DATE AS days_left
      FROM meters m
      JOIN apartments a USING (apartment_id) JOIN buildings b USING (building_id)
      LEFT JOIN countries co USING (country_id)
      CROSS JOIN LATERAL (SELECT (m.view_number + make_interval(years => s.value::int))::date AS until
                          FROM settings s WHERE s.key = 'verification_years') x
      WHERE m.active AND x.until <= CURRENT_DATE + $1::int
      ORDER BY x.until`, [days]);
  }

  /** План осмотров: квартиры, где в квартале осмотра ещё не было (правило — раз в квартал). */
  inspectionPlan(q: { from: string; to: string }) {
    return this.db.query(`
      SELECT ${TENANT}, a.stop,
             (SELECT MAX(prophylaxis) FROM inspections i WHERE i.apartment_id = a.apartment_id AND i.prophylaxis < $1) AS last_inspection
      FROM apartments a JOIN buildings b USING (building_id)
      WHERE a.date_count < $2
        AND NOT EXISTS (SELECT 1 FROM inspections i WHERE i.apartment_id = a.apartment_id
                        AND i.prophylaxis >= $1 AND i.prophylaxis < $2)
      ORDER BY last_inspection NULLS FIRST, b.address, a.flat`, [q.from, q.to]);
  }

  inspectors(fromRaw?: string, toRaw?: string) {
    const c = new Check();
    const from = c.date(fromRaw, 'С', true, false);
    const to = c.date(toRaw, 'По', true, false);
    c.done();
    if (from! > to!) reject('Начало периода позже конца');
    return this.db.query(`
      SELECT s.surname, COUNT(*) AS inspections, COUNT(i.defect) AS defects, SUM(i.pay_defect) AS paid_for_defects
      FROM inspections i JOIN inspectors s USING (inspector_id)
      WHERE i.prophylaxis BETWEEN $1 AND $2
      GROUP BY s.surname ORDER BY paid_for_defects DESC, s.surname`, [from, to]);
  }

  /** Сводка по районам: дома, абоненты, потребление, начислено, оплачено, долг за месяц. */
  districts(period: string) {
    return this.db.query(`
      SELECT d.district,
             COUNT(DISTINCT b.building_id) AS buildings,
             COUNT(DISTINCT a.apartment_id) AS apartments,
             COALESCE(SUM(r.consumption), 0) AS consumption,
             COALESCE(SUM(r.pay_month), 0) AS charged,
             COALESCE(SUM(r.pay_month) FILTER (WHERE r.paid_date IS NOT NULL), 0) AS paid,
             COALESCE(SUM(r.pay_month) FILTER (WHERE r.paid_date IS NULL), 0) AS debt
      FROM districts d
      LEFT JOIN buildings b ON b.district_id = d.district_id
      LEFT JOIN apartments a ON a.building_id = b.building_id
      LEFT JOIN readings r ON r.apartment_id = a.apartment_id AND r.period = $1
      GROUP BY d.district ORDER BY d.district`, [period]);
  }
}
