import { Logger } from '@nestjs/common';
import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';

import {
  NotesService,
  type NoteStatisticsDto,
} from '../../modules/notes/index.js';
import { NOTE_REPORTS_QUEUE } from './note-reports.js';

/** Example worker: computes note statistics outside the request that asked for them. */
@Processor(NOTE_REPORTS_QUEUE)
export class NoteReportsProcessor extends WorkerHost {
  private readonly logger = new Logger(NoteReportsProcessor.name);
  private reportedError = false;

  constructor(private readonly notes: NotesService) {
    super();
  }

  override process(_job: Job): Promise<NoteStatisticsDto> {
    return this.notes.statistics();
  }

  /** Connection errors (Redis down) are retried by BullMQ; logged once per outage. */
  @OnWorkerEvent('error')
  onError(error: Error): void {
    if (this.reportedError) return;
    this.reportedError = true;
    this.logger.warn({ err: error }, 'note report worker cannot reach Redis');
  }

  @OnWorkerEvent('ready')
  onReady(): void {
    this.reportedError = false;
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, error: Error): void {
    this.logger.warn(
      { jobId: job?.id, attempts: job?.attemptsMade, err: error },
      'note report failed',
    );
  }
}
