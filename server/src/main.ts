import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { ApartmentsService } from './apartments.service';
import { BillingService } from './billing.service';
import { BuildingsService } from './buildings.service';
import {
  ApartmentsController, BuildingsController, InspectionsController, MetaController, ReadingsController, ReportsController,
} from './controllers';
import { DatabaseService } from './db/database.service';
import { InspectionsService } from './inspections.service';
import { PgErrorsFilter } from './pg-errors.filter';
import { RefsService } from './refs.service';
import { ReportsService } from './reports.service';
import { SeedService } from './seed.service';
import { SettingsService } from './settings.service';

@Module({
  controllers: [MetaController, BuildingsController, ApartmentsController, ReadingsController, InspectionsController, ReportsController],
  providers: [DatabaseService, RefsService, SettingsService, BuildingsService, ApartmentsService, BillingService,
    InspectionsService, ReportsService, SeedService],
})
class AppModule {}

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.useBodyParser('json', { limit: '5mb' }); // фото здания передаётся в base64
  app.useGlobalFilters(new PgErrorsFilter());
  app.enableShutdownHooks();
  const clientDist = join(__dirname, '..', '..', 'client', 'dist');
  if (existsSync(clientDist)) app.useStaticAssets(clientDist);
  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port);
  console.log(`Газкомплект: http://localhost:${port}`);
}
bootstrap();
