import { Injectable } from '@nestjs/common';
import { DatabaseService, Db } from './db/database.service';

/** Справочники: значения вводятся текстом, новые добавляются автоматически. */
export const REFS = {
  districts: { table: 'districts', id: 'district_id', col: 'district', max: 15, title: 'Район' },
  materials: { table: 'materials', id: 'material_id', col: 'material', max: 15, title: 'Тип стен' },
  floors: { table: 'floor_types', id: 'floor_id', col: 'floor', max: 15, title: 'Тип перекрытий' },
  owners: { table: 'owners', id: 'owner_id', col: 'owner', max: 15, title: 'Балансодержатель' },
  countries: { table: 'countries', id: 'country_id', col: 'country', max: 15, title: 'Страна изготовления' },
  inspectors: { table: 'inspectors', id: 'inspector_id', col: 'surname', max: 20, title: 'Инспектор' },
} as const;
export type RefName = keyof typeof REFS;

@Injectable()
export class RefsService {
  constructor(private readonly db: DatabaseService) {}

  async all(): Promise<Record<string, string[]>> {
    const result: Record<string, string[]> = {};
    for (const [name, r] of Object.entries(REFS)) {
      result[name] = (await this.db.query(`SELECT ${r.col} AS v FROM ${r.table} ORDER BY ${r.col}`)).map((x) => x.v);
    }
    return result;
  }

  /** ID значения в справочнике; если значения нет — добавляет его. Пустое значение → null. */
  async idOf(name: RefName, value: string | null, db?: Db): Promise<number | null> {
    if (!value) return null;
    const r = REFS[name];
    const found = await this.db.one(`SELECT ${r.id} AS id FROM ${r.table} WHERE ${r.col} = $1`, [value], db);
    if (found) return found.id;
    return (await this.db.one(`INSERT INTO ${r.table} (${r.col}) VALUES ($1) RETURNING ${r.id} AS id`, [value], db))!.id;
  }
}
