import { ApiProperty } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsIn, IsUUID } from 'class-validator';

import { PageMeta } from '../../../core/http/pagination.js';
import { UserSummaryDto } from '../../users/index.js';
import { ROLES, type Role } from '../permissions.js';

export class UserIdParams {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  id!: string;
}

export class SetRolesDto {
  @ApiProperty({
    type: [String],
    enum: ROLES,
    description: 'Replaces every role of the user.',
  })
  @IsArray()
  @ArrayMaxSize(ROLES.length)
  @IsIn(ROLES, { each: true })
  roles!: Role[];
}

export class UserPageDto extends PageMeta {
  @ApiProperty({ type: [UserSummaryDto] }) data!: UserSummaryDto[];
}
