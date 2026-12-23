import { PlainError } from './source-error.ts'

// Accept numeric account IDs, the display form used by Google Ads and the act_ form used by Meta.
export function accountId(value: string): string {
  const input = value.trim().replace(/^act_(?=\d)/,'')
  if (/^\d{1,32}$/.test(input)) return input
  if (/^\d{3}-\d{3}-\d{4}$/.test(input)) return input.replaceAll('-', '')
  throw new PlainError('Use the numeric account ID from Google Ads or Meta Ads Manager. The dashed Google form is fine too.')
}
