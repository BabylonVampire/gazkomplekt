/**
 * Схема БД «Газкомплект». Поля варианта 28 разнесены по таблицам (3НФ):
 *   справочники: districts (District), materials (Material), floor_types (Floor), owners (Owner),
 *                countries (MadeIn), inspectors (Surname);
 *   buildings   — Address, District, Material, Floor, Picture, Owner, Doorway, Flats;
 *   apartments  — LastName, FirstName, Patronymic, Passport, Flat, FlatType, People, Phone,
 *                 Account, DateCount, Stop;
 *   meters      — Number, ViewNumber, MadeIn, WhenMade;
 *   readings    — DateView, Result, PayMonth;
 *   inspections — Prophylaxis, PayDefect, Surname (через inspectors);
 *   settings    — тарифы и нормативы, по которым считаются начисления.
 */
export const SCHEMA = `
CREATE TABLE IF NOT EXISTS districts   (district_id  SERIAL PRIMARY KEY, district VARCHAR(15) NOT NULL UNIQUE);
CREATE TABLE IF NOT EXISTS materials   (material_id  SERIAL PRIMARY KEY, material VARCHAR(15) NOT NULL UNIQUE);
CREATE TABLE IF NOT EXISTS floor_types (floor_id     SERIAL PRIMARY KEY, floor    VARCHAR(15) NOT NULL UNIQUE);
CREATE TABLE IF NOT EXISTS owners      (owner_id     SERIAL PRIMARY KEY, owner    VARCHAR(15) NOT NULL UNIQUE);
CREATE TABLE IF NOT EXISTS countries   (country_id   SERIAL PRIMARY KEY, country  VARCHAR(15) NOT NULL UNIQUE);
CREATE TABLE IF NOT EXISTS inspectors  (inspector_id SERIAL PRIMARY KEY, surname  VARCHAR(20) NOT NULL UNIQUE);

CREATE TABLE IF NOT EXISTS buildings (
  building_id  SERIAL PRIMARY KEY,
  address      VARCHAR(60) NOT NULL UNIQUE,
  district_id  INTEGER NOT NULL REFERENCES districts,
  material_id  INTEGER REFERENCES materials,
  floor_id     INTEGER REFERENCES floor_types,
  picture      BYTEA,
  picture_type VARCHAR(40),
  owner_id     INTEGER REFERENCES owners,
  doorway      SMALLINT NOT NULL CHECK (doorway BETWEEN 1 AND 99),
  flats        SMALLINT NOT NULL CHECK (flats BETWEEN 1 AND 999)
);

CREATE TABLE IF NOT EXISTS apartments (
  apartment_id SERIAL PRIMARY KEY,
  building_id  INTEGER NOT NULL REFERENCES buildings,
  flat         SMALLINT NOT NULL CHECK (flat BETWEEN 1 AND 999),
  flat_type    SMALLINT NOT NULL CHECK (flat_type BETWEEN 1 AND 9),
  people       SMALLINT NOT NULL CHECK (people BETWEEN 0 AND 99),
  last_name    VARCHAR(20) NOT NULL,
  first_name   VARCHAR(20) NOT NULL,
  patronymic   VARCHAR(20),
  passport     VARCHAR(20) NOT NULL UNIQUE,
  phone        VARCHAR(15),
  account      VARCHAR(15) NOT NULL UNIQUE,
  date_count   DATE NOT NULL,
  stop         BOOLEAN NOT NULL DEFAULT FALSE,
  UNIQUE (building_id, flat)
);

CREATE TABLE IF NOT EXISTS meters (
  meter_id     SERIAL PRIMARY KEY,
  apartment_id INTEGER NOT NULL REFERENCES apartments ON DELETE CASCADE,
  number       VARCHAR(10) NOT NULL UNIQUE,
  view_number  DATE NOT NULL,
  country_id   INTEGER REFERENCES countries,
  when_made    DATE NOT NULL,
  start_result NUMERIC(10,3) NOT NULL DEFAULT 0 CHECK (start_result >= 0),
  active       BOOLEAN NOT NULL DEFAULT TRUE,
  CHECK (when_made <= view_number)
);
-- у квартиры не может быть двух действующих счётчиков
CREATE UNIQUE INDEX IF NOT EXISTS meters_one_active ON meters (apartment_id) WHERE active;

CREATE TABLE IF NOT EXISTS readings (
  reading_id   SERIAL PRIMARY KEY,
  apartment_id INTEGER NOT NULL REFERENCES apartments,
  meter_id     INTEGER REFERENCES meters,
  period       DATE NOT NULL CHECK (EXTRACT(DAY FROM period) = 1),
  date_view    DATE NOT NULL,
  result       NUMERIC(10,3) CHECK (result >= 0),
  consumption  NUMERIC(10,3) NOT NULL CHECK (consumption >= 0),
  method       VARCHAR(12) NOT NULL CHECK (method IN ('meter', 'norm', 'norm_expired')),
  tariff       NUMERIC(8,2) NOT NULL CHECK (tariff > 0),
  pay_month    NUMERIC(12,2) NOT NULL CHECK (pay_month >= 0),
  paid_date    DATE,
  UNIQUE (apartment_id, period),
  CHECK (paid_date IS NULL OR paid_date >= date_view),
  CHECK (method = 'norm' OR meter_id IS NOT NULL),
  CHECK (method <> 'meter' OR result IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS inspections (
  inspection_id SERIAL PRIMARY KEY,
  apartment_id  INTEGER NOT NULL REFERENCES apartments,
  prophylaxis   DATE NOT NULL,
  inspector_id  INTEGER NOT NULL REFERENCES inspectors,
  defect        VARCHAR(200),
  pay_defect    NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (pay_defect >= 0),
  receipt       VARCHAR(20) UNIQUE,
  -- дефект и его стоимость указываются только вместе
  CHECK ((defect IS NULL) = (pay_defect = 0))
);

CREATE TABLE IF NOT EXISTS settings (
  key   VARCHAR(40) PRIMARY KEY,
  value NUMERIC(12,3) NOT NULL CHECK (value > 0),
  title VARCHAR(100) NOT NULL
);
INSERT INTO settings (key, value, title) VALUES
  ('tariff',             8.75, 'Тариф за 1 м³ газа, руб.'),
  ('norm',               10,   'Норматив потребления на 1 человека в месяц, м³'),
  ('verification_years', 10,   'Межповерочный интервал счётчика, лет')
ON CONFLICT (key) DO NOTHING;
`;
