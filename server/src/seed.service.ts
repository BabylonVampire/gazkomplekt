import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { addMonths, addYears, fmt, monthStart, parseDate, today } from './common/check';
import { ApartmentsService } from './apartments.service';
import { BillingService } from './billing.service';
import { BuildingsService } from './buildings.service';
import { DatabaseService, Db } from './db/database.service';
import { SCHEMA } from './db/schema';
import { InspectionsService } from './inspections.service';

const addDays = (s: string, n: number) => { const d = parseDate(s); d.setDate(d.getDate() + n); return fmt(d); };
const minDate = (a: string, b: string) => (a < b ? a : b);

/** Рисунок дома (SVG) для поля Picture моковых данных. */
function housePicture(floors: number, doorways: number, color: string): string {
  const w = 60 + doorways * 70, h = 30 + floors * 26;
  let windows = '';
  for (let f = 0; f < floors; f++) {
    for (let x = 0; x < doorways * 3; x++) {
      windows += `<rect x="${40 + x * 23}" y="${50 + f * 26}" width="13" height="15" fill="#cfe6ff" stroke="#55626f"/>`;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w + 40}" height="${h + 70}" viewBox="0 0 ${w + 40} ${h + 70}">
  <rect width="100%" height="100%" fill="#eef3f7"/><rect x="0" y="${h + 40}" width="100%" height="30" fill="#9cc58a"/>
  <rect x="20" y="40" width="${w}" height="${h}" fill="${color}" stroke="#444"/>${windows}
  <polygon points="12,42 ${w / 2 + 20},8 ${w + 28},42" fill="#7a4b3a"/></svg>`;
}

const BUILDINGS = [
  { address: 'ул. Ленина, д. 12', district: 'Центральный', material: 'Кирпич', floor: 'Ж/б плиты', owner: 'УК «Уютный дом»', doorway: 4, flats: 64, floors: 5, color: '#c98b6b' },
  { address: 'пр. Мира, д. 45', district: 'Советский', material: 'Панель', floor: 'Ж/б плиты', owner: 'ТСЖ «Рассвет»', doorway: 6, flats: 108, floors: 9, color: '#c9c3b6' },
  { address: 'ул. Гагарина, д. 7', district: 'Ленинский', material: 'Кирпич', floor: 'Деревянные', owner: 'УК «Жилсервис»', doorway: 2, flats: 16, floors: 2, color: '#b5675a' },
  { address: 'ул. Садовая, д. 3, корп. 2', district: 'Кировский', material: 'Монолит', floor: 'Монолитные', owner: 'УК «Уютный дом»', doorway: 3, flats: 90, floors: 10, color: '#a9b8c9' },
  { address: 'ул. Победы, д. 21', district: 'Центральный', material: 'Блоки', floor: 'Ж/б плиты', owner: 'МУП «ЖКХ»', doorway: 1, flats: 12, floors: 3, color: '#d8c99b' },
];

// [дом, кв., вид, жильцов, фамилия, имя, отчество, паспорт, телефон, книжка, лет назад выдана, задвижка, счётчик]
type MeterSeed = { number: string; made_in: string; viewYearsAgo: number; start: number };
const APARTMENTS: [number, number, number, number, string, string, string, string, string, string, number, boolean, MeterSeed | null][] = [
  [0, 5, 1, 3, 'Иванов', 'Иван', 'Петрович', '4510 123456', '8 900 101-01-01', '10-0005', 8, true, { number: 'СГ-100231', made_in: 'Россия', viewYearsAgo: 3, start: 1520.4 }],
  [0, 17, 1, 2, 'Смирнова', 'Ольга', 'Игоревна', '4511 234567', '8 900 101-01-02', '10-0017', 5, true, { number: 'СГ-100877', made_in: 'Германия', viewYearsAgo: 2, start: 310 }],
  [0, 33, 2, 4, 'Кузнецов', 'Андрей', 'Сергеевич', '4512 345678', '8 900 101-01-03', '10-0033', 12, false, { number: 'BK-77310', made_in: 'Германия', viewYearsAgo: 9.88, start: 8350.25 }],
  [0, 48, 1, 1, 'Попова', 'Мария', 'Алексеевна', '4513 456789', '8 900 101-01-04', '10-0048', 3, false, null],
  [1, 2, 1, 2, 'Васильев', 'Николай', 'Юрьевич', '4514 567890', '8 901 202-02-01', '20-0002', 6, true, { number: 'СГ-204512', made_in: 'Беларусь', viewYearsAgo: 4, start: 2210 }],
  [1, 56, 2, 5, 'Петрова', 'Анна', 'Викторовна', '4515 678901', '8 901 202-02-02', '20-0056', 10, false, null],
  [1, 87, 1, 3, 'Соколов', 'Дмитрий', 'Олегович', '4516 789012', '8 901 202-02-03', '20-0087', 7, true, { number: 'СГ-205100', made_in: 'Россия', viewYearsAgo: 1, start: 405.5 }],
  [1, 101, 1, 2, 'Михайлов', 'Сергей', 'Андреевич', '4517 890123', '8 901 202-02-04', '20-0101', 13, false, { number: 'ГР-11002', made_in: 'Россия', viewYearsAgo: 11, start: 9020 }],
  [2, 3, 3, 1, 'Новикова', 'Татьяна', 'Михайловна', '4518 901234', '8 902 303-03-01', '30-0003', 15, false, null],
  [2, 11, 1, 4, 'Фёдоров', 'Алексей', 'Николаевич', '4519 012345', '8 902 303-03-02', '30-0011', 4, true, { number: 'СГ-301777', made_in: 'Китай', viewYearsAgo: 2.5, start: 1100 }],
  [3, 14, 1, 2, 'Морозова', 'Елена', 'Павловна', '4520 112233', '8 903 404-04-01', '40-0014', 2, true, { number: 'СГ-400145', made_in: 'Россия', viewYearsAgo: 1.5, start: 120 }],
  [3, 45, 1, 3, 'Волков', 'Игорь', 'Владимирович', '4521 223344', '8 903 404-04-02', '40-0045', 6, true, { number: 'СГ-400450', made_in: 'Беларусь', viewYearsAgo: 5, start: 3300.7 }],
  [3, 77, 2, 6, 'Алексеева', 'Ирина', 'Борисовна', '4522 334455', '8 903 404-04-03', '40-0077', 9, false, null],
  [4, 1, 1, 2, 'Лебедев', 'Павел', 'Ильич', '4523 445566', '8 904 505-05-01', '50-0001', 11, false, { number: 'СГ-500010', made_in: 'Германия', viewYearsAgo: 6, start: 6400 }],
  [4, 7, 1, 1, 'Козлова', 'Наталья', 'Сергеевна', '4524 556677', '8 904 505-05-02', '50-0007', 4, true, { number: 'СГ-500070', made_in: 'Россия', viewYearsAgo: 3.5, start: 980 }],
  [4, 12, 3, 4, 'Степанов', 'Виктор', 'Олегович', '4525 667788', '8 904 505-05-03', '50-0012', 1, false, null],
];

const MISSING_LAST_MONTH = new Set([3, 9]);       // не сдали показания за прошлый месяц
const UNPAID: Record<number, number[]> = { 1: [1], 5: [1, 2], 8: [1], 11: [1], 13: [1, 2, 3] }; // месяцев назад
const INSPECTORS = ['Петров', 'Смирнова', 'Ковалёв'];
const DEFECTS: Record<string, [string, number]> = {
  '2:-2': ['Утечка в резьбовом соединении на опуске', 850],
  '5:-1': ['Замена гибкой подводки к плите', 1450],
  '7:-3': ['Неисправен кран на опуске', 2100],
  '12:-1': ['Не горит конфорка, чистка форсунки', 600],
  '0:0': ['Подтяжка соединения, замена прокладки', 450],
};

@Injectable()
export class SeedService implements OnModuleInit {
  private readonly log = new Logger('Seed');

  constructor(
    private readonly db: DatabaseService,
    private readonly buildings: BuildingsService,
    private readonly apartments: ApartmentsService,
    private readonly billing: BillingService,
    private readonly inspections: InspectionsService,
  ) {}

  async onModuleInit() {
    await this.db.connect();
    await this.db.tx((db) => this.db.query(SCHEMA, [], db));
    if ((await this.db.one('SELECT COUNT(*) AS n FROM buildings'))!.n > 0) return;
    await this.db.tx((db) => this.seed(db));
    this.log.log('База заполнена тестовыми данными');
  }

  private async seed(db: Db) {
    const now = today();
    const buildingIds: number[] = [];
    for (const b of BUILDINGS) {
      const id = await this.buildings.save(null, b, db);
      const svg = housePicture(b.floors, b.doorway, b.color);
      await this.buildings.setPicture(id, { data: Buffer.from(svg).toString('base64'), type: 'image/svg+xml' }, db);
      buildingIds.push(id);
    }

    for (const [i, [bi, flat, type, people, last, first, patr, passport, phone, account, years, stop, meter]] of APARTMENTS.entries()) {
      const dateCount = addMonths(now, -Math.round(years * 12));
      const dto: Record<string, unknown> = {
        building_id: buildingIds[bi], flat, flat_type: type, people, last_name: last, first_name: first, patronymic: patr,
        passport, phone, account, date_count: dateCount, stop,
      };
      if (meter) {
        const view = addMonths(now, -Math.round(meter.viewYearsAgo * 12));
        Object.assign(dto, { number: meter.number, made_in: meter.made_in, view_number: view,
          when_made: addMonths(view, -3), start_result: meter.start });
      }
      const aptId = await this.apartments.save(null, dto, db);

      // начисления за 4 последних месяца
      let value = meter?.start ?? 0;
      for (let k = 4; k >= 1; k--) {
        if (k === 1 && MISSING_LAST_MONTH.has(i)) continue;
        const period = addMonths(monthStart(now), -k);
        const dateView = addDays(period, 24);
        value = Math.round((value + 8 + ((i * 7 + k * 13) % 30) + ((i + k) % 10) / 10) * 1000) / 1000;
        const charge = await this.billing.create({ apartment_id: aptId, date_view: dateView, result: meter ? value : null }, db);
        if (!(UNPAID[i] ?? []).includes(k)) {
          await this.billing.pay(charge.reading_id, { paid_date: minDate(addDays(dateView, 3 + (i % 5)), now) }, db);
        }
      }

      // профилактические осмотры: 3 прошлых квартала и текущий
      const qStart = `${now.slice(0, 4)}-${String(Math.floor((Number(now.slice(5, 7)) - 1) / 3) * 3 + 1).padStart(2, '0')}-01`;
      for (let q = -3; q <= 0; q++) {
        if (q === -1 && i === 4) continue; // пропущенный осмотр
        if (q === 0 && i % 2 === 1) continue; // в текущем квартале осмотрены не все
        const date = addDays(addMonths(qStart, q * 3), 5 + ((i * 5) % 50));
        if (date > now || date < dateCount) continue;
        const [defect, pay] = DEFECTS[`${i}:${q}`] ?? [null, 0];
        await this.inspections.save(null, { apartment_id: aptId, prophylaxis: date,
          surname: INSPECTORS[(i + q + 3) % 3], defect, pay_defect: pay }, db);
      }
    }
  }
}
