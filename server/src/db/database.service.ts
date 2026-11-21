import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { Pool, PoolClient, types } from 'pg';

// DATE — строкой 'YYYY-MM-DD' (без сдвига часовых поясов), NUMERIC и COUNT — числами
types.setTypeParser(1082, (v) => v);
types.setTypeParser(1700, (v) => parseFloat(v));
types.setTypeParser(20, (v) => parseInt(v, 10));

/** Клиент, через который выполняется запрос: пул или соединение внутри транзакции. */
export type Db = Pick<PoolClient, 'query'>;
export type Row = Record<string, any>;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

@Injectable()
export class DatabaseService implements OnModuleDestroy {
  version = '';
  private pool?: Pool;
  private ready?: Promise<void>;
  private readonly log = new Logger('Database');

  connect(): Promise<void> {
    this.ready ??= this.open();
    return this.ready;
  }

  /** Подключение с повторами: в Docker СУБД может стартовать позже приложения. */
  private async open() {
    const attempts = Number(process.env.DB_CONNECT_ATTEMPTS ?? 30);
    for (let i = 1; ; i++) {
      try {
        this.pool = await this.openPool();
        this.version = String((await this.pool.query('SHOW server_version')).rows[0].server_version).split(' ')[0];
        this.log.log(`Подключено к PostgreSQL ${this.version}`);
        return;
      } catch (e) {
        if (i >= attempts) throw new Error(`Не удалось подключиться к PostgreSQL: ${(e as Error).message}`);
        this.log.warn(`PostgreSQL недоступен (${(e as Error).message}), попытка ${i}/${attempts}…`);
        await sleep(2000);
      }
    }
  }

  private async openPool(): Promise<Pool> {
    const config = {
      host: process.env.PGHOST ?? 'localhost',
      port: Number(process.env.PGPORT ?? 5432),
      user: process.env.PGUSER ?? 'gaz',
      password: process.env.PGPASSWORD ?? '',
      connectionTimeoutMillis: 3000,
    };
    const database = process.env.PGDATABASE ?? 'gazkomplekt';
    const pool = new Pool({ ...config, database });
    try {
      await pool.query('SELECT 1');
      return pool;
    } catch (e) {
      await pool.end();
      if ((e as { code?: string }).code !== '3D000') throw e; // базы ещё нет — создаём
      const admin = new Pool({ ...config, database: 'postgres' });
      try {
        await admin.query(`CREATE DATABASE "${database.replace(/"/g, '')}"`);
      } finally {
        await admin.end();
      }
      this.log.log(`Создана база данных ${database}`);
      const created = new Pool({ ...config, database });
      await created.query('SELECT 1');
      return created;
    }
  }

  async query<T = Row>(sql: string, params: unknown[] = [], db?: Db): Promise<T[]> {
    await this.connect();
    return (await (db ?? this.pool!).query(sql, params)).rows as T[];
  }

  async one<T = Row>(sql: string, params: unknown[] = [], db?: Db): Promise<T | undefined> {
    return (await this.query<T>(sql, params, db))[0];
  }

  /** Выполняет fn в транзакции: при любой ошибке все изменения откатываются. */
  async tx<T>(fn: (db: Db) => Promise<T>): Promise<T> {
    await this.connect();
    const client = await this.pool!.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  }

  async onModuleDestroy() {
    await this.pool?.end();
  }
}
