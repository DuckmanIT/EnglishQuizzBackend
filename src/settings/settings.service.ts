import { Injectable } from '@nestjs/common';
import type { AuthUser } from '../auth/auth-user.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { userGone } from '../users/users.service.js';
import { daysBetween, localDate } from '../study/day.js';
import type { SettingsDto, UpdateSettingsDto } from './dto/settings.dto.js';

/** For users without a row yet. Same values as the column defaults in the schema. */
const DEFAULT_SETTINGS: SettingsDto = {
  soundEnabled: true,
  soundVolume: 70,
  secondsPerQuestion: null,
  autoAdvance: false,
  autoAdvanceDelayMs: 1500,
  examDate: null,
  examName: null,
  daysUntilExam: null,
  speechVoice: null,
  speechRate: 1,
};

const select = {
  soundEnabled: true,
  soundVolume: true,
  secondsPerQuestion: true,
  autoAdvance: true,
  autoAdvanceDelayMs: true,
  examDate: true,
  examName: true,
  speechVoice: true,
  speechRate: true,
  user: { select: { timezone: true } },
} satisfies Prisma.UserSettingsSelect;

@Injectable()
export class SettingsService {
  constructor(private readonly prisma: PrismaService) {}

  async get(user: AuthUser): Promise<SettingsDto> {
    const settings = await this.prisma.userSettings.findUnique({
      where: { userId: user.id },
      select,
    });
    return settings ? toSettingsDto(settings) : DEFAULT_SETTINGS;
  }

  async update(user: AuthUser, dto: UpdateSettingsDto): Promise<SettingsDto> {
    const data = {
      ...dto,
      examDate: dto.examDate && new Date(`${dto.examDate}T00:00:00Z`),
    };
    try {
      const settings = await this.prisma.userSettings.upsert({
        where: { userId: user.id },
        create: { userId: user.id, ...data },
        update: data,
        select,
      });
      return toSettingsDto(settings);
    } catch (error) {
      // The access token outlived the account.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2003'
      ) {
        throw userGone();
      }
      throw error;
    }
  }
}

function toSettingsDto({
  user,
  ...settings
}: Prisma.UserSettingsGetPayload<{ select: typeof select }>): SettingsDto {
  const examDate = settings.examDate?.toISOString().slice(0, 10) ?? null;
  const today = localDate(new Date(), user.timezone);
  return {
    ...settings,
    examDate,
    daysUntilExam: examDate ? daysBetween(today, examDate) : null,
  };
}
