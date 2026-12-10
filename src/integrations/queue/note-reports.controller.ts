import { randomUUID } from 'node:crypto';

import { Controller, Get, HttpCode, Param, Post, Res } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import {
  ApiAcceptedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import type { Queue } from 'bullmq';
import { IsUUID } from 'class-validator';
import type { Response } from 'express';

import { AppException } from '../../core/http/app-exception.js';
import { ApiProblem } from '../../core/openapi/api-problem.decorator.js';
import { NoteStatisticsDto } from '../../modules/notes/index.js';
import { NOTE_REPORTS_QUEUE } from './note-reports.js';

const STATUSES = ['queued', 'running', 'completed', 'failed'] as const;
type ReportStatus = (typeof STATUSES)[number];

export class NoteReportIdParams {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  id!: string;
}

export class NoteReportDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ enum: STATUSES }) status!: ReportStatus;
  @ApiPropertyOptional({ type: NoteStatisticsDto }) result?: NoteStatisticsDto;
}

function statusOf(state: string): ReportStatus {
  if (state === 'completed') return 'completed';
  if (state === 'failed') return 'failed';
  if (state === 'active') return 'running';
  return 'queued';
}

@ApiTags('queue')
@Controller('note-reports')
export class NoteReportsController {
  constructor(@InjectQueue(NOTE_REPORTS_QUEUE) private readonly queue: Queue) {}

  @Post()
  @HttpCode(202)
  @ApiOperation({
    summary: 'Request a note statistics report (processed by a BullMQ worker)',
  })
  @ApiAcceptedResponse({
    type: NoteReportDto,
    description: 'Queued; poll `Location` for the result',
  })
  async createNoteReport(
    @Res({ passthrough: true }) response: Response,
  ): Promise<NoteReportDto> {
    // Opaque IDs: BullMQ's default IDs are sequential integers.
    const job = await this.queue.add('statistics', {}, { jobId: randomUUID() });
    const id = String(job.id);
    response.location(`/v1/note-reports/${id}`);
    return { id, status: 'queued' };
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a note statistics report' })
  @ApiOkResponse({ type: NoteReportDto })
  @ApiProblem(404, 'Report not found', ['NOT_FOUND'])
  @ApiProblem(422, 'Invalid report ID', ['VALIDATION_ERROR'])
  async getNoteReport(
    @Param() params: NoteReportIdParams,
  ): Promise<NoteReportDto> {
    // State first, then the job: completion is final, so a job read after a completed state
    // always carries its return value. The other order can answer completed with a stale result.
    const state = await this.queue.getJobState(params.id);
    const job =
      state === 'unknown' ? undefined : await this.queue.getJob(params.id);
    if (!job) throw new AppException(404, 'NOT_FOUND', 'Report not found');
    const status = statusOf(state);
    return {
      id: params.id,
      status,
      ...(status === 'completed'
        ? { result: job.returnvalue as NoteStatisticsDto }
        : {}),
    };
  }
}
