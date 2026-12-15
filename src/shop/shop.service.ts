import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { AuthUser } from '../auth/auth-user.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { activeShield } from '../stats/streak.js';
import { StudyCalendarService } from '../stats/study-calendar.service.js';
import { userGone } from '../users/users.service.js';
import {
  CATALOGUE,
  findShopItem,
  type ShopItem,
  type ShopItemType,
} from './catalogue.js';
import type { ShopDto, UpdateEquipmentDto } from './dto/shop.dto.js';

@Injectable()
export class ShopService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly calendar: StudyCalendarService,
  ) {}

  async get(
    user: AuthUser,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<ShopDto> {
    const profile = await db.user.findUnique({
      where: { id: user.id },
      select: {
        coinBalance: true,
        avatarId: true,
        backgroundId: true,
        shopPurchases: { select: { itemId: true } },
      },
    });
    if (!profile) throw userGone();
    const now = new Date();
    const { today, shields } = await this.calendar.forUser(user.id, now, db);
    const shield = activeShield(shields, today);
    const bought = new Set(profile.shopPurchases.map(({ itemId }) => itemId));

    return {
      coinBalance: profile.coinBalance,
      items: CATALOGUE.map((item) => ({
        ...item,
        isOwned:
          item.type === 'STREAK_SHIELD'
            ? shield !== undefined
            : item.price === 0 || bought.has(item.id),
        isEquipped:
          item.id === profile.avatarId || item.id === profile.backgroundId,
      })),
      streakShield: shield
        ? { startsOn: shield.startsOn, endsOn: shield.endsOn }
        : null,
    };
  }

  async purchase(user: AuthUser, itemId: string): Promise<ShopDto> {
    const item = this.find(itemId);
    return this.prisma.$transaction(async (tx) => {
      // One purchase at a time per user: a concurrent one waits here, then sees this one's result.
      // NO KEY, so it doesn't hold up inserts that merely reference the user.
      await tx.$queryRaw`SELECT 1 FROM "User" WHERE id = ${user.id}::uuid FOR NO KEY UPDATE`;
      const shop = await this.get(user, tx);
      if (owns(shop, item)) {
        throw new ConflictException({
          code: 'SHOP_ALREADY_OWNED',
          message: 'You already have this item',
        });
      }
      if (shop.coinBalance < item.price) {
        throw new ConflictException({
          code: 'SHOP_NOT_ENOUGH_COINS',
          message: `This item costs ${item.price} coins, you have ${shop.coinBalance}`,
        });
      }

      const timesBought = await tx.shopPurchase.count({
        where: { userId: user.id, itemId: item.id },
      });
      const { id: purchaseId } = await tx.shopPurchase.create({
        data: {
          userId: user.id,
          itemId: item.id,
          number: timesBought + 1,
          price: item.price,
        },
      });
      await tx.coinTransaction.create({
        data: {
          userId: user.id,
          amount: -item.price,
          reason: 'SHOP_PURCHASE',
          purchaseId,
        },
      });
      await tx.user.update({
        where: { id: user.id },
        data: { coinBalance: { decrement: item.price } },
      });
      return this.get(user, tx);
    });
  }

  async equip(user: AuthUser, dto: UpdateEquipmentDto): Promise<ShopDto> {
    const shop = await this.get(user);
    if (dto.avatarId) this.checkSlot(shop, dto.avatarId, 'AVATAR');
    if (dto.backgroundId) this.checkSlot(shop, dto.backgroundId, 'BACKGROUND');
    await this.prisma.user.updateMany({
      where: { id: user.id },
      data: { avatarId: dto.avatarId, backgroundId: dto.backgroundId },
    });
    return this.get(user);
  }

  private checkSlot(shop: ShopDto, itemId: string, slot: ShopItemType): void {
    const item = this.find(itemId);
    if (item.type !== slot) {
      throw new BadRequestException({
        code: 'SHOP_WRONG_SLOT',
        message: `${item.id} cannot be used as ${slot}`,
      });
    }
    if (!owns(shop, item)) {
      throw new ForbiddenException({
        code: 'SHOP_NOT_OWNED',
        message: 'Buy this item before using it',
      });
    }
  }

  private find(id: string): ShopItem {
    const item = findShopItem(id);
    if (!item) {
      throw new NotFoundException({
        code: 'SHOP_ITEM_NOT_FOUND',
        message: 'Shop item not found',
      });
    }
    return item;
  }
}

function owns(shop: ShopDto, item: ShopItem): boolean {
  return shop.items.some(({ id, isOwned }) => id === item.id && isOwned);
}
