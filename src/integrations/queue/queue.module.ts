import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import { NotesModule } from '../../modules/notes/index.js';
import { redisConfig, type RedisConfig } from '../redis/index.js';
import { NOTE_REPORTS_QUEUE } from './note-reports.js';
import { NoteReportsController } from './note-reports.controller.js';
import { ReportQueue } from './report-queue.js';
import { NoteReportsProcessor } from './note-reports.processor.js';

/**
 * BullMQ on the redis integration's server. The worker runs in the API process; move
 * `NoteReportsProcessor` into a separate entry point to scale workers independently.
 */
@Module({
  imports: [
    BullModule.forRootAsync({
      imports: [ConfigModule.forFeature(redisConfig)],
      inject: [redisConfig.KEY],
      useFactory: (config: RedisConfig) => ({
        connection: { url: config.url, maxRetriesPerRequest: null },
        prefix: 'queue',
      }),
    }),
    BullModule.registerQueue({ name: NOTE_REPORTS_QUEUE }),
    ConfigModule.forFeature(redisConfig),
    NotesModule,
  ],
  controllers: [NoteReportsController],
  providers: [NoteReportsProcessor, ReportQueue],
})
export class QueueModule {}
