import { randomUUID } from 'node:crypto';

import {
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import { IsUUID } from 'class-validator';
import type { Request, Response } from 'express';

import { AppException } from '../../core/http/app-exception.js';
import { ApiProblem } from '../../core/openapi/api-problem.decorator.js';
import { NoteStatisticsDto } from '../../modules/notes/index.js';
import { ReportQueue } from './report-queue.js';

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
  constructor(private readonly queue: ReportQueue) {}

  @Post()
  @HttpCode(202)
  @ApiOperation({
    summary: 'Request a note statistics report (processed by a BullMQ worker)',
  })
  @ApiAcceptedResponse({
    type: NoteReportDto,
    description: 'Queued; poll `Location` for the result',
    headers: {
      Location: {
        description: 'Relative URL of the queued report',
        schema: { type: 'string', format: 'uri-reference' },
      },
    },
  })
  @ApiProblem(503, 'Report queue unavailable', [
    'SERVICE_UNAVAILABLE',
    'INTERNAL_ERROR',
  ])
  async createNoteReport(
    @Res({ passthrough: true }) response: Response,
    @Req() request: Request,
  ): Promise<NoteReportDto> {
    // Opaque IDs: BullMQ's default IDs are sequential integers.
    const id = randomUUID();
    await this.queue.enqueue(id, request.principal?.userId);
    response.location(`/v1/note-reports/${id}`);
    return { id, status: 'queued' };
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a note statistics report' })
  @ApiOkResponse({ type: NoteReportDto })
  @ApiProblem(404, 'Report not found', ['NOT_FOUND'])
  @ApiProblem(422, 'Invalid report ID', ['VALIDATION_ERROR'])
  @ApiProblem(503, 'Report queue unavailable', [
    'SERVICE_UNAVAILABLE',
    'INTERNAL_ERROR',
  ])
  async getNoteReport(
    @Param() params: NoteReportIdParams,
    @Req() request: Request,
  ): Promise<NoteReportDto> {
    const { state, job } = await this.queue.getReport(params.id);
    if (!job || job.data.requesterId !== request.principal?.userId)
      throw new AppException(404, 'NOT_FOUND', 'Report not found');
    const status = statusOf(state);
    return {
      id: params.id,
      status,
      ...(status === 'completed' ? { result: job.returnvalue } : {}),
    };
  }
}
