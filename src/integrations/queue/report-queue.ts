import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';

import { AppException } from '../../core/http/app-exception.js';
import type { NoteStatisticsDto } from '../../modules/notes/index.js';
import { redisConfig, type RedisConfig } from '../redis/index.js';
import { NOTE_REPORTS_QUEUE } from './note-reports.js';

interface ReportJob {
  requesterId?: string;
}

/** Requests use a separate, bounded Redis connection. The worker owns version checks and retries. */
@Injectable()
export class ReportQueue implements OnApplicationShutdown {
  private readonly connection: Redis;
  private readonly queue: Queue<ReportJob, NoteStatisticsDto, 'statistics'>;

  constructor(@Inject(redisConfig.KEY) config: RedisConfig) {
    this.connection = new Redis(config.url, {
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      connectTimeout: 2000,
      commandTimeout: 2000,
    });
    this.queue = new Queue(NOTE_REPORTS_QUEUE, {
      connection: this.connection,
      prefix: 'queue',
      skipWaitingForReady: true,
      skipVersionCheck: true,
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 1000 },
        removeOnComplete: { age: 24 * 60 * 60, count: 1000 },
        removeOnFail: { age: 7 * 24 * 60 * 60 },
      },
    });
    // Request failures are reported by the HTTP filter. Connection retries can occur while idle.
    this.queue.on('error', () => undefined);
  }

  async enqueue(id: string, requesterId: string | undefined): Promise<void> {
    await this.run(() =>
      this.queue.add(
        'statistics',
        requesterId === undefined ? {} : { requesterId },
        { jobId: id },
      ),
    );
  }

  getReport(id: string) {
    return this.run(async () => {
      // Read the state first so a completed job always has the corresponding result.
      const state = await this.queue.getJobState(id);
      const job = state === 'unknown' ? undefined : await this.queue.getJob(id);
      return { state, job };
    });
  }

  async onApplicationShutdown(): Promise<void> {
    try {
      await this.queue.close();
    } finally {
      this.connection.disconnect();
    }
  }

  private async run<T>(operation: () => Promise<T>): Promise<T> {
    const unavailable = (cause?: unknown) =>
      new AppException(503, 'SERVICE_UNAVAILABLE', 'Report queue unavailable', {
        cause,
      });
    if (this.connection.status !== 'ready') throw unavailable();
    try {
      return await operation();
    } catch (error) {
      throw unavailable(error);
    }
  }
}
