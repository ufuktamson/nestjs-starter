import { Injectable } from '@nestjs/common';

import { CacheService } from '../../core/cache/cache.service.js';
import { PrismaService } from '../../core/database/prisma.service.js';
import { AppException } from '../../core/http/app-exception.js';
import { toPage, type Page } from '../../core/http/pagination.js';
import { Clock } from '../../core/time/clock.js';
import type { Note } from '../../generated/prisma/client.js';
import type {
  CreateNoteDto,
  NoteDto,
  NoteStatisticsDto,
  UpdateNoteDto,
} from './dto/note.dto.js';

const CACHE_TTL_SECONDS = 60;
const DEFAULT_PAGE_SIZE = 20;
const DAY_MS = 24 * 60 * 60 * 1000;

const cacheKey = (id: string) => `notes:${id}`;

function toNoteDto(note: Note): NoteDto {
  return {
    id: note.id,
    title: note.title,
    body: note.body,
    createdAt: note.createdAt.toISOString(),
    updatedAt: note.updatedAt.toISOString(),
  };
}

const notFound = () => new AppException(404, 'NOT_FOUND', 'Note not found');

/** Example domain service: owns the `notes` table and is the only code that queries it. */
@Injectable()
export class NotesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
    private readonly clock: Clock,
  ) {}

  async list(
    limit = DEFAULT_PAGE_SIZE,
    cursor?: string,
  ): Promise<Page<NoteDto>> {
    // UUIDv7 identifiers sort by creation time, so the newest notes come first.
    const rows = await this.prisma.note.findMany({
      where: cursor === undefined ? {} : { id: { lt: cursor } },
      orderBy: { id: 'desc' },
      take: limit + 1,
    });
    return toPage(rows, limit, toNoteDto);
  }

  async get(id: string): Promise<NoteDto> {
    const note = await this.cache.getOrLoad(
      cacheKey(id),
      CACHE_TTL_SECONDS,
      async () => {
        const row = await this.prisma.note.findUnique({ where: { id } });
        return row === null ? null : toNoteDto(row);
      },
    );
    if (note === null) throw notFound();
    return note;
  }

  async create(input: CreateNoteDto): Promise<NoteDto> {
    const note = await this.prisma.note.create({
      data: { title: input.title, body: input.body ?? '' },
    });
    return toNoteDto(note);
  }

  async update(id: string, input: UpdateNoteDto): Promise<NoteDto> {
    const [note] = await this.prisma.note.updateManyAndReturn({
      where: { id },
      data: {
        ...(input.title === undefined ? {} : { title: input.title }),
        ...(input.body === undefined ? {} : { body: input.body }),
      },
    });
    if (!note) throw notFound();
    await this.cache.delete(cacheKey(id));
    return toNoteDto(note);
  }

  async remove(id: string): Promise<void> {
    const { count } = await this.prisma.note.deleteMany({ where: { id } });
    await this.cache.delete(cacheKey(id));
    if (count === 0) throw notFound();
  }

  async statistics(): Promise<NoteStatisticsDto> {
    const since = new Date(this.clock.now().getTime() - 7 * DAY_MS);
    const [totalNotes, createdLast7Days] = await Promise.all([
      this.prisma.note.count(),
      this.prisma.note.count({ where: { createdAt: { gte: since } } }),
    ]);
    return { totalNotes, createdLast7Days };
  }
}
