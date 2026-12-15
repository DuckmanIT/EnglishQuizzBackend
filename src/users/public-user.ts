import { ApiProperty } from '@nestjs/swagger';
import type { User } from '../generated/prisma/client.js';

/** What other users may see of an account. Never add the email here. */
export class PublicUserDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: String, nullable: true })
  displayName: string | null;

  @ApiProperty({ type: String, nullable: true })
  avatarUrl: string | null;
}

/** Use in Prisma queries so nothing private is even loaded. */
export const publicUserSelect = {
  id: true,
  displayName: true,
  avatarUrl: true,
} as const;

export function toPublicUser(
  user: Pick<User, keyof typeof publicUserSelect>,
): PublicUserDto {
  return {
    id: user.id,
    displayName: user.displayName,
    avatarUrl: user.avatarUrl,
  };
}
