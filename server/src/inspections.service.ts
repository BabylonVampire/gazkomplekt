import { Injectable, NotFoundException } from '@nestjs/common';
import { Check, reject } from './common/check';
import { DatabaseService, Db } from './db/database.service';
import { RefsService } from './refs.service';

export const quarterOf = (date: string) => `${date.slice(0, 4)}-Q${Math.floor((Number(date.slice(5, 7)) - 1) / 3) + 1}`;

/**
 * Профилактические осмотры газовых плит. По правилам ТБ инспектор осматривает плиту раз в квартал.
 * Если найдена неисправность, она устраняется сразу за счёт абонента: указывается дефект и стоимость
 * (PayDefect), оплата принимается на месте — выписывается квитанция с уникальным номером.
 */
@Injectable()
export class InspectionsService {
  constructor(private readonly db: DatabaseService, private readonly refs: RefsService) {}

  list(filters: { from?: string; to?: string; apartment_id?: string }) {
    const where: string[] = [];
    const params: unknown[] = [];
    if (filters.from) { params.push(filters.from); where.push(`i.prophylaxis >= $${params.length}`); }
    if (filters.to) { params.push(filters.to); where.push(`i.prophylaxis <= $${params.length}`); }
    if (filters.apartment_id) { params.push(Number(filters.apartment_id)); where.push(`i.apartment_id = $${params.length}`); }
    return this.db.query(`
      SELECT i.inspection_id, i.apartment_id, a.account, a.last_name || ' ' || a.first_name AS tenant, b.address, a.flat,
             i.prophylaxis, to_char(i.prophylaxis, 'YYYY-"Q"Q') AS quarter, s.surname, i.defect, i.pay_defect, i.receipt
      FROM inspections i
      JOIN apartments a ON a.apartment_id = i.apartment_id
      JOIN buildings b ON b.building_id = a.building_id
      JOIN inspectors s ON s.inspector_id = i.inspector_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY i.prophylaxis DESC, b.address, a.flat`, params);
  }

  async save(id: number | null, dto: Record<string, unknown>, db?: Db) {
    const c = new Check();
    const aptId = c.int(dto.apartment_id, 'Абонент', 1, 2 ** 31 - 1);
    const date = c.date(dto.prophylaxis, 'Дата осмотра');
    const surname = c.text(dto.surname, 'Инспектор', 20, true);
    const defect = c.text(dto.defect, 'Обнаруженный дефект', 200);
    const pay = c.num(dto.pay_defect || 0, 'Стоимость исправления', 0, 1000000);
    c.done();
    if (defect && !pay) reject('Указан дефект — укажите стоимость его исправления (оплачивается абонентом)');
    if (!defect && pay) reject('Стоимость исправления указывается только вместе с описанием дефекта');

    const run = async (db: Db) => {
      const apt = await this.db.one('SELECT date_count FROM apartments WHERE apartment_id = $1 FOR UPDATE', [aptId], db);
      if (!apt) reject('Абонент не найден');
      if (date! < apt.date_count) reject(`Дата осмотра раньше выдачи абонентской книжки (${apt.date_count})`);
      // плановый осмотр — один раз в квартал
      const same = await this.db.one(`
        SELECT prophylaxis FROM inspections
        WHERE apartment_id = $1 AND inspection_id <> $2 AND date_trunc('quarter', prophylaxis) = date_trunc('quarter', $3::date)`,
        [aptId, id ?? 0, date], db);
      if (same) reject(`В квартале ${quarterOf(date!)} осмотр этой квартиры уже проведён (${same.prophylaxis})`);
      const inspectorId = await this.refs.idOf('inspectors', surname, db);
      let inspectionId: number;
      if (id) {
        const old = await this.db.one('SELECT 1 FROM inspections WHERE inspection_id = $1', [id], db);
        if (!old) throw new NotFoundException('Осмотр не найден');
        await this.db.query(`UPDATE inspections SET apartment_id=$2, prophylaxis=$3, inspector_id=$4, defect=$5, pay_defect=$6
                             WHERE inspection_id=$1`, [id, aptId, date, inspectorId, defect, pay ?? 0], db);
        inspectionId = id;
      } else {
        inspectionId = (await this.db.one(`INSERT INTO inspections (apartment_id, prophylaxis, inspector_id, defect, pay_defect)
                                          VALUES ($1,$2,$3,$4,$5) RETURNING inspection_id`, [aptId, date, inspectorId, defect, pay ?? 0], db))!.inspection_id;
      }
      // квитанция выписывается только при платном устранении дефекта
      const receipt = defect ? `К-${date!.slice(0, 4)}-${String(inspectionId).padStart(6, '0')}` : null;
      await this.db.query('UPDATE inspections SET receipt = $2 WHERE inspection_id = $1', [inspectionId, receipt], db);
      return { inspection_id: inspectionId, receipt };
    };
    return db ? run(db) : this.db.tx(run);
  }

  async remove(id: number) {
    const r = await this.db.one('DELETE FROM inspections WHERE inspection_id = $1 RETURNING inspection_id', [id]);
    if (!r) throw new NotFoundException('Осмотр не найден');
  }
}
