import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import type { Response } from 'express';

/**
 * Последний рубеж: если ограничение БД сработало раньше проверки в сервисе
 * (например, при одновременных запросах), пользователь получает понятное сообщение, а не 500.
 */
@Catch()
export class PgErrorsFilter implements ExceptionFilter {
  private readonly log = new Logger('Errors');

  catch(e: any, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    if (e instanceof HttpException) {
      res.status(e.getStatus()).json(e.getResponse());
      return;
    }
    const messages: Record<string, [number, string]> = {
      '23505': [409, 'Такая запись уже существует'],
      '23503': [409, 'Операция нарушает связь с другими записями'],
      '23514': [400, 'Значение нарушает ограничение целостности'],
      '22001': [400, 'Значение слишком длинное'],
      '22P02': [400, 'Некорректный формат значения'],
      '22007': [400, 'Некорректная дата'],
      '22008': [400, 'Некорректная дата'],
    };
    const known = e?.code && messages[e.code];
    if (known) {
      res.status(known[0]).json({ statusCode: known[0], message: `${known[1]}${e.constraint ? ` (${e.constraint})` : ''}` });
      return;
    }
    this.log.error(e?.stack ?? e);
    res.status(500).json({ statusCode: 500, message: 'Внутренняя ошибка сервера' });
  }
}
