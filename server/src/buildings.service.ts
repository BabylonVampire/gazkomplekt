import { Injectable, NotFoundException } from '@nestjs/common';
import { Check, reject } from './common/check';
import { DatabaseService, Db } from './db/database.service';
import { RefsService } from './refs.service';

const MAX_PICTURE = 2 * 1024 * 1024;

@Injectable()
export class BuildingsService {
  constructor(private readonly db: DatabaseService, private readonly refs: RefsService) {}

  list() {
    return this.db.query(`
      SELECT b.building_id, b.address, d.district, m.material, f.floor, o.owner, b.doorway, b.flats,
             b.picture IS NOT NULL AS has_picture,
             (SELECT COUNT(*) FROM apartments a WHERE a.building_id = b.building_id) AS registered
      FROM buildings b
      JOIN districts d ON d.district_id = b.district_id
      LEFT JOIN materials m ON m.material_id = b.material_id
      LEFT JOIN floor_types f ON f.floor_id = b.floor_id
      LEFT JOIN owners o ON o.owner_id = b.owner_id
      ORDER BY b.address`);
  }

  async save(id: number | null, dto: Record<string, unknown>, db?: Db): Promise<number> {
    const c = new Check();
    const address = c.text(dto.address, 'Адрес', 60, true);
    const district = c.text(dto.district, 'Район', 15, true);
    const material = c.text(dto.material, 'Тип стен', 15);
    const floor = c.text(dto.floor, 'Тип перекрытий', 15);
    const owner = c.text(dto.owner, 'Балансодержатель', 15);
    const doorway = c.int(dto.doorway, 'Количество подъездов', 1, 99);
    const flats = c.int(dto.flats, 'Количество квартир', 1, 999);
    c.done();
    if (doorway! > flats!) reject('Подъездов не может быть больше, чем квартир');

    const run = async (db: Db) => {
      if (await this.db.one('SELECT 1 FROM buildings WHERE address = $1 AND building_id <> $2', [address, id ?? 0], db)) {
        reject(`Дом с адресом «${address}» уже есть`);
      }
      if (id) {
        await this.get(id, db);
        // нельзя уменьшить число квартир ниже номера уже зарегистрированной квартиры
        const max = await this.db.one('SELECT MAX(flat) AS m FROM apartments WHERE building_id = $1', [id], db);
        if (max?.m && flats! < max.m) reject(`В доме зарегистрирована квартира №${max.m} — квартир не может быть меньше`);
      }
      const values = [address, await this.refs.idOf('districts', district, db), await this.refs.idOf('materials', material, db),
        await this.refs.idOf('floors', floor, db), await this.refs.idOf('owners', owner, db), doorway, flats];
      if (id) {
        await this.db.query(`UPDATE buildings SET address=$1, district_id=$2, material_id=$3, floor_id=$4, owner_id=$5,
                             doorway=$6, flats=$7 WHERE building_id=$8`, [...values, id], db);
        return id;
      }
      return (await this.db.one(`INSERT INTO buildings (address, district_id, material_id, floor_id, owner_id, doorway, flats)
                                 VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING building_id`, values, db))!.building_id;
    };
    return db ? run(db) : this.db.tx(run);
  }

  async get(id: number, db?: Db) {
    const b = await this.db.one('SELECT building_id, flats FROM buildings WHERE building_id = $1', [id], db);
    if (!b) throw new NotFoundException('Дом не найден');
    return b;
  }

  async remove(id: number) {
    await this.get(id);
    const n = await this.db.one('SELECT COUNT(*) AS n FROM apartments WHERE building_id = $1', [id]);
    if (n!.n > 0) reject(`В доме зарегистрировано абонентов: ${n!.n}. Сначала удалите их`);
    await this.db.query('DELETE FROM buildings WHERE building_id = $1', [id]);
  }

  // ---------- фото здания (поле Picture) ----------
  async picture(id: number) {
    const p = await this.db.one('SELECT picture, picture_type FROM buildings WHERE building_id = $1', [id]);
    if (!p?.picture) throw new NotFoundException('Фото не загружено');
    return { data: p.picture as Buffer, type: p.picture_type as string };
  }

  async setPicture(id: number, dto: { data?: string; type?: string }, db?: Db) {
    await this.get(id, db);
    if (!dto.data) {
      await this.db.query('UPDATE buildings SET picture = NULL, picture_type = NULL WHERE building_id = $1', [id], db);
      return;
    }
    if (!/^image\/(png|jpeg|gif|webp|svg\+xml)$/.test(dto.type ?? '')) reject('Фото должно быть изображением (PNG, JPEG, GIF, WEBP, SVG)');
    const data = Buffer.from(dto.data, 'base64');
    if (data.length > MAX_PICTURE) reject('Размер фото — не более 2 МБ');
    await this.db.query('UPDATE buildings SET picture = $2, picture_type = $3 WHERE building_id = $1', [id, data, dto.type], db);
  }
}
