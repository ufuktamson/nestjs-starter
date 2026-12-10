import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';

const MAX_PAGE_SIZE = 100;

/** `?limit=20&cursor=…` (api-contracts.md). Cursors are opaque to clients. */
export class CursorPageQuery {
  @ApiPropertyOptional({ minimum: 1, maximum: MAX_PAGE_SIZE, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_SIZE)
  limit?: number;

  @ApiPropertyOptional({
    description: 'The `nextCursor` of the previous page.',
  })
  @IsOptional()
  @IsUUID()
  cursor?: string;
}

export interface Page<T> {
  data: T[];
  nextCursor: string | null;
}

/**
 * Builds a page from `limit + 1` rows ordered by `id`, so that the extra row signals more data.
 */
export function toPage<T extends { id: string }, R>(
  rows: T[],
  limit: number,
  map: (row: T) => R,
): Page<R> {
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  return {
    data: items.map(map),
    nextCursor: rows.length > limit && last ? last.id : null,
  };
}

export class PageMeta {
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Null on the last page.',
  })
  nextCursor!: string | null;
}
