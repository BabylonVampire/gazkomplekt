import { Body, Controller, Delete, Get, Param, ParseIntPipe, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { ApartmentsService } from './apartments.service';
import { BillingService, METHODS } from './billing.service';
import { BuildingsService } from './buildings.service';
import { DatabaseService } from './db/database.service';
import { InspectionsService } from './inspections.service';
import { RefsService } from './refs.service';
import { ReportsService } from './reports.service';
import { SettingsService } from './settings.service';

type Dto = Record<string, unknown>;
const ok = { ok: true };

@Controller('api')
export class MetaController {
  constructor(private db: DatabaseService, private refs: RefsService, private settings: SettingsService) {}

  /** Всё, что нужно интерфейсу при загрузке: справочники, тарифы, версия СУБД. */
  @Get('meta')
  async meta() {
    return { db: `PostgreSQL ${this.db.version}`, refs: await this.refs.all(), settings: await this.settings.list(), methods: METHODS };
  }

  @Put('settings')
  updateSettings(@Body() dto: Dto) { return this.settings.update(dto); }
}

@Controller('api/buildings')
export class BuildingsController {
  constructor(private s: BuildingsService) {}
  @Get() list() { return this.s.list(); }
  @Post() async add(@Body() dto: Dto) { return { building_id: await this.s.save(null, dto) }; }
  @Put(':id') async update(@Param('id', ParseIntPipe) id: number, @Body() dto: Dto) { await this.s.save(id, dto); return ok; }
  @Delete(':id') async remove(@Param('id', ParseIntPipe) id: number) { await this.s.remove(id); return ok; }

  @Get(':id/picture')
  async picture(@Param('id', ParseIntPipe) id: number, @Res() res: Response) {
    const p = await this.s.picture(id);
    res.type(p.type).set('Cache-Control', 'no-cache').send(p.data);
  }
  @Put(':id/picture')
  async setPicture(@Param('id', ParseIntPipe) id: number, @Body() dto: { data?: string; type?: string }) {
    await this.s.setPicture(id, dto);
    return ok;
  }
}

@Controller('api/apartments')
export class ApartmentsController {
  constructor(private s: ApartmentsService) {}
  @Get() list(@Query('q') q?: string) { return this.s.list(q); }
  @Post() async add(@Body() dto: Dto) { return { apartment_id: await this.s.save(null, dto) }; }
  @Put(':id') async update(@Param('id', ParseIntPipe) id: number, @Body() dto: Dto) { await this.s.save(id, dto); return ok; }
  @Delete(':id') async remove(@Param('id', ParseIntPipe) id: number) { await this.s.remove(id); return ok; }
}

@Controller('api/readings')
export class ReadingsController {
  constructor(private s: BillingService) {}
  @Get() list(@Query() q: Record<string, string>) { return this.s.list(q); }
  @Post() add(@Body() dto: Dto) { return this.s.create(dto); }
  @Put(':id') update(@Param('id', ParseIntPipe) id: number, @Body() dto: Dto) { return this.s.update(id, dto); }
  @Delete(':id') async remove(@Param('id', ParseIntPipe) id: number) { await this.s.remove(id); return ok; }
  @Post(':id/pay') async pay(@Param('id', ParseIntPipe) id: number, @Body() dto: Dto) { await this.s.pay(id, dto); return ok; }
  @Delete(':id/pay') async unpay(@Param('id', ParseIntPipe) id: number) { await this.s.unpay(id); return ok; }
}

@Controller('api/inspections')
export class InspectionsController {
  constructor(private s: InspectionsService) {}
  @Get() list(@Query() q: Record<string, string>) { return this.s.list(q); }
  @Post() add(@Body() dto: Dto) { return this.s.save(null, dto); }
  @Put(':id') update(@Param('id', ParseIntPipe) id: number, @Body() dto: Dto) { return this.s.save(id, dto); }
  @Delete(':id') async remove(@Param('id', ParseIntPipe) id: number) { await this.s.remove(id); return ok; }
}

@Controller('api/reports')
export class ReportsController {
  constructor(private s: ReportsService) {}
  @Get() catalog() { return this.s.catalog(); }
  @Get(':id') run(@Param('id') id: string, @Query() q: Record<string, string>) { return this.s.run(id, q); }
}
