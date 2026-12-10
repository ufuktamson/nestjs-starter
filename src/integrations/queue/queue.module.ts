import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import { NotesModule } from '../../modules/notes/index.js';
import { redisConfig, type RedisConfig } from '../redis/index.js';
import { NOTE_REPORTS_QUEUE } from './note-reports.js';
import { NoteReportsController } from './note-reports.controller.js';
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
    BullModule.registerQueue({
      name: NOTE_REPORTS_QUEUE,
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 1000 },
        removeOnComplete: { age: 24 * 60 * 60, count: 1000 },
        removeOnFail: { age: 7 * 24 * 60 * 60 },
      },
    }),
    NotesModule,
  ],
  controllers: [NoteReportsController],
  providers: [NoteReportsProcessor],
})
export class QueueModule {}
