CREATE TABLE "StudioTestPayment" (
  "id" TEXT NOT NULL,
  "orgId" TEXT NOT NULL,
  "shopId" TEXT NOT NULL,
  "product" TEXT NOT NULL,
  "paymentId" TEXT,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "validUntil" TIMESTAMP(3),
  CONSTRAINT "StudioTestPayment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "StudioTestPayment_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "StudioTestPayment_paymentId_key" ON "StudioTestPayment"("paymentId");
CREATE UNIQUE INDEX "StudioTestPayment_orgId_shopId_product_key" ON "StudioTestPayment"("orgId", "shopId", "product");
