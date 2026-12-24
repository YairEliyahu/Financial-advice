import { labels } from '../../shared/labels';

export function isInsurerInstitution(input: {
  manufacturerType?: string | null;
  institutionTypeName?: string | null;
}): boolean {
  return input.manufacturerType === 'INSURANCE' || input.institutionTypeName === 'חברות ביטוח';
}

export function powerOfAttorneyHint(input: {
  manufacturerType?: string | null;
  institutionTypeName?: string | null;
}): string {
  return isInsurerInstitution(input)
    ? labels.clientProducts.powerOfAttorneyInsurer
    : labels.clientProducts.powerOfAttorneyHouse;
}
