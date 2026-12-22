import { PlainError } from './source-error.ts'

// Accept numeric customer IDs and the display form used by Google Ads.
export function accountId(value: string): string {
  const input = value.trim()
  if (/^\d{1,32}$/.test(input)) return input
  if (/^\d{3}-\d{3}-\d{4}$/.test(input)) return input.replaceAll('-', '')
  throw new PlainError('Use a numeric Google Ads customer ID or its standard dashed form.')
}
