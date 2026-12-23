import type { BeneficiaryDto } from '@sumu/contracts';

export const beneficiaryName = (beneficiary: BeneficiaryDto): string =>
  beneficiary.nickname ?? beneficiary.player.displayName;
