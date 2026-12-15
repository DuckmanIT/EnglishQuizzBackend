-- AlterEnum
ALTER TYPE "CoinReason" ADD VALUE 'SHOP_PURCHASE';

-- AlterTable
ALTER TABLE "CoinTransaction" ADD COLUMN     "purchaseId" UUID;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "avatarId" TEXT,
ADD COLUMN     "backgroundId" TEXT;

-- CreateTable
CREATE TABLE "ShopPurchase" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "itemId" TEXT NOT NULL,
    "number" INTEGER NOT NULL DEFAULT 1,
    "price" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShopPurchase_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ShopPurchase_userId_itemId_number_key" ON "ShopPurchase"("userId", "itemId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "CoinTransaction_purchaseId_key" ON "CoinTransaction"("purchaseId");

-- AddForeignKey
ALTER TABLE "CoinTransaction" ADD CONSTRAINT "CoinTransaction_purchaseId_fkey" FOREIGN KEY ("purchaseId") REFERENCES "ShopPurchase"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShopPurchase" ADD CONSTRAINT "ShopPurchase_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Coins can be spent from now on: the database itself refuses a negative balance.
ALTER TABLE "User" ADD CONSTRAINT "User_coinBalance_check" CHECK ("coinBalance" >= 0);
