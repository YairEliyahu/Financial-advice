import { z } from 'zod';

export const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const agorot = z.number().int().nonnegative();
const feeRate = z.number().min(0).max(1);

export const createAssetSchema = z.object({
  productId: z.string().uuid(),
  institutionId: z.string().uuid(),
  variantId: z.string().uuid().nullable().optional(),
  trackName: z.string().trim().max(120).nullable().optional(),
  investmentTrackId: z.string().uuid().nullable().optional(),
  managedByMe: z.boolean().optional(),
  powerOfAttorney: z.boolean().optional(),
  openedOn: isoDate,
  asOf: isoDate.optional(),
  balanceAgorot: agorot.nullable().optional(),
  monthlyDepositAgorot: agorot.nullable().optional(),
  oneTimeDepositAgorot: agorot.nullable().optional(),
  managementFeeRate: feeRate.nullable().optional(),
});

export const updateAssetSchema = z
  .object({
    productId: z.string().uuid().optional(),
    institutionId: z.string().uuid().optional(),
    variantId: z.string().uuid().nullable().optional(),
    trackName: z.string().trim().max(120).nullable().optional(),
    investmentTrackId: z.string().uuid().nullable().optional(),
    managedByMe: z.boolean().optional(),
    powerOfAttorney: z.boolean().optional(),
    openedOn: isoDate.optional(),
    status: z.enum(['active', 'transferred']).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'empty' });

export const balanceSchema = z
  .object({
    asOf: isoDate,
    balanceAgorot: agorot.nullable().optional(),
    monthlyDepositAgorot: agorot.nullable().optional(),
    oneTimeDepositAgorot: agorot.nullable().optional(),
    managementFeeRate: feeRate.nullable().optional(),
  })
  .refine(
    (value) =>
      value.balanceAgorot !== undefined ||
      value.monthlyDepositAgorot !== undefined ||
      value.oneTimeDepositAgorot !== undefined ||
      value.managementFeeRate !== undefined,
    { message: 'empty' },
  );

export const closeAssetSchema = z.object({
  closedOn: isoDate,
});

export function assetInputError(error: z.ZodError, fallback: string): string {
  const negative = error.issues.some(
    (issue) =>
      issue.code === 'too_small' &&
      issue.path.some((part) => part === 'balanceAgorot' || part === 'monthlyDepositAgorot' || part === 'oneTimeDepositAgorot'),
  );
  if (negative) {
    return 'סכום לא יכול להיות שלילי';
  }
  return fallback;
}
