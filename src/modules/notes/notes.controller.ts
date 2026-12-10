import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';

import { CursorPageQuery } from '../../core/http/pagination.js';
import { ApiProblem } from '../../core/openapi/api-problem.decorator.js';
import {
  CreateNoteDto,
  NoteDto,
  NoteIdParams,
  NotePageDto,
  UpdateNoteDto,
} from './dto/note.dto.js';
import { NotesService } from './notes.service.js';

@ApiTags('notes')
@Controller('notes')
export class NotesController {
  constructor(private readonly notes: NotesService) {}

  @Get()
  @ApiOperation({ summary: 'List notes, newest first (cursor pagination)' })
  @ApiOkResponse({ type: NotePageDto })
  @ApiProblem(422, 'Invalid query parameters', ['VALIDATION_ERROR'])
  listNotes(@Query() query: CursorPageQuery): Promise<NotePageDto> {
    return this.notes.list(query.limit, query.cursor);
  }

  @Post()
  @ApiOperation({ summary: 'Create a note' })
  @ApiCreatedResponse({
    type: NoteDto,
    description: 'Created; `Location` names the new note',
  })
  @ApiProblem(422, 'Invalid request body', ['VALIDATION_ERROR'])
  async createNote(
    @Body() body: CreateNoteDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<NoteDto> {
    const note = await this.notes.create(body);
    response.location(`/v1/notes/${note.id}`);
    return note;
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a note' })
  @ApiOkResponse({ type: NoteDto })
  @ApiProblem(404, 'Note not found', ['NOT_FOUND'])
  @ApiProblem(422, 'Invalid note ID', ['VALIDATION_ERROR'])
  getNote(@Param() params: NoteIdParams): Promise<NoteDto> {
    return this.notes.get(params.id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a note' })
  @ApiOkResponse({ type: NoteDto })
  @ApiProblem(404, 'Note not found', ['NOT_FOUND'])
  @ApiProblem(422, 'Invalid request', ['VALIDATION_ERROR'])
  updateNote(
    @Param() params: NoteIdParams,
    @Body() body: UpdateNoteDto,
  ): Promise<NoteDto> {
    return this.notes.update(params.id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete a note' })
  @ApiNoContentResponse({ description: 'Deleted' })
  @ApiProblem(404, 'Note not found', ['NOT_FOUND'])
  @ApiProblem(422, 'Invalid note ID', ['VALIDATION_ERROR'])
  deleteNote(@Param() params: NoteIdParams): Promise<void> {
    return this.notes.remove(params.id);
  }
}
