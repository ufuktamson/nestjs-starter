import { Type } from 'class-transformer';
import { IsInt, IsString, Min, ValidateNested } from 'class-validator';
import { describe, expect, it } from 'vitest';

import { AppException } from './app-exception.js';
import { createValidationPipe } from './validation.js';
import { CursorPageQuery, toPage } from './pagination.js';

class Child {
  @IsInt() @Min(1) count!: number;
}

class Parent {
  @IsString() name!: string;
  @ValidateNested() @Type(() => Child) child!: Child;
}

const validate = async (
  value: unknown,
  metatype: new () => object,
): Promise<unknown> => {
  try {
    return (await createValidationPipe().transform(value, {
      type: 'body',
      metatype,
    })) as unknown;
  } catch (error) {
    return error;
  }
};

describe('validation pipe', () => {
  it('answers 422 with flattened, nested field errors and no values', async () => {
    const error = await validate(
      { name: 7, child: { count: 0 }, extra: 'secret-value' },
      Parent,
    );
    expect(error).toBeInstanceOf(AppException);
    const exception = error as AppException;
    expect(exception.getStatus()).toBe(422);
    expect(exception.code).toBe('VALIDATION_ERROR');
    expect(
      exception.errors?.map((entry) => `${entry.field}:${entry.code}`).sort(),
    ).toEqual([
      'child.count:min',
      'extra:whitelistValidation',
      'name:isString',
    ]);
    expect(JSON.stringify(exception.errors)).not.toContain('secret-value');
  });

  it('transforms valid input into the DTO class', async () => {
    const value = await validate({ limit: '5' }, CursorPageQuery);
    expect(value).toBeInstanceOf(CursorPageQuery);
    expect(value).toEqual({ limit: 5 });
  });
});

describe('toPage', () => {
  it('returns a cursor only when another page exists', () => {
    const rows = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    expect(toPage(rows, 2, (row) => row.id)).toEqual({
      data: ['a', 'b'],
      nextCursor: 'b',
    });
    expect(toPage(rows.slice(0, 2), 2, (row) => row.id)).toEqual({
      data: ['a', 'b'],
      nextCursor: null,
    });
  });
});
