import type { Fields, Item, Mutation, Scope } from './types.ts'
import { responsive } from './creative.ts'
import { check, date, integer, object, oneOf, str } from './validate.ts'

function soapDate(day: string): Fields {
  return { Day: Number(day.slice(8)), Month: Number(day.slice(5, 7)), Year: Number(day.slice(0, 4)) }
}

function money(micros: number): string {
  const digits = String(micros).padStart(7, '0')
  return digits.slice(0, -6) + '.' + digits.slice(-6)
}

export function microsoft(scope: Scope, item: Item, parent: string | null): { desired: Fields; mutation: Mutation | null } {
  const kind = oneOf(item.kind, ['campaign', 'adGroup', 'ad'], 'Microsoft entity')
  const creating = item.action === 'create'
  const desired: Fields = {}
  const native: Fields = {}
  const fields = item.fields

  if (creating || item.action === 'edit') {
    if (kind === 'campaign') {
      object(fields, 'Microsoft campaign', creating ? ['name', 'dailyBudgetMicros', 'language'] : ['name', 'dailyBudgetMicros'])
      if (creating || fields.name !== undefined) desired.name = native.Name = str(fields.name, 'name')
      if (creating || fields.dailyBudgetMicros !== undefined) {
        desired.dailyBudgetMicros = integer(fields.dailyBudgetMicros, 'dailyBudgetMicros')
        native.DailyBudget = money(desired.dailyBudgetMicros)
      }
      if (creating) {
        desired.language = oneOf(fields.language, ['English'], 'Microsoft Search language')
        native.Languages = { string: [desired.language] }
        native.CampaignType = 'Search'
        native.BudgetType = 'DailyBudgetStandard'
        native.BiddingScheme = { type: 'EnhancedCpcBiddingScheme' }
      }
    } else if (kind === 'adGroup') {
      object(fields, 'Microsoft ad group', ['name', 'cpcBidMicros', 'startDate', 'endDate'])
      if (creating || fields.name !== undefined) desired.name = native.Name = str(fields.name, 'name')
      if (creating || fields.cpcBidMicros !== undefined) {
        desired.cpcBidMicros = integer(fields.cpcBidMicros, 'cpcBidMicros')
        native.CpcBid = { Amount: money(desired.cpcBidMicros) }
      }
      for (const key of ['startDate', 'endDate']) {
        if (fields[key] !== undefined) {
          const day = date(fields[key], key)
          desired[key] = day
          native[key === 'startDate' ? 'StartDate' : 'EndDate'] = soapDate(day)
        }
      }
    } else {
      object(fields, 'Microsoft responsive ad', ['headlines', 'descriptions', 'finalUrl'])
      const ad = responsive(fields.headlines, fields.descriptions, fields.finalUrl)
      Object.assign(desired, ad)
      native.Headlines = { AssetLink: ad.headlines.map(Text => ({ Asset: { type: 'TextAsset', Text } })) }
      native.Descriptions = { AssetLink: ad.descriptions.map(Text => ({ Asset: { type: 'TextAsset', Text } })) }
      native.FinalUrls = { string: [ad.finalUrl] }
    }
  } else {
    object(fields, 'status fields', [])
  }

  if (creating || item.action !== 'edit') {
    desired.status = creating || item.action === 'pause' ? 'paused' : 'enabled'
    native.Status = desired.status === 'paused' ? 'Paused' : 'Active'
  }
  check(Object.keys(desired).length, 'Microsoft change has no fields')
  if (!creating) native.Id = item.target

  const entity = kind === 'campaign' ? 'Campaign' : kind === 'adGroup' ? 'AdGroup' : 'Ad'
  const plural = entity + 's'
  const parentField = kind === 'campaign' ? 'AccountId' : kind === 'adGroup' ? 'CampaignId' : 'AdGroupId'
  const mutation: Mutation = { provider: 'microsoft', action: (creating ? 'Add' : 'Update') + plural,
    body: { [parentField]: parent ?? scope.account, [plural]: { [entity]: [native] } } }
  if (kind === 'ad') mutation.adType = 'ResponsiveSearchAd'
  return { desired, mutation: item.parent && !parent ? null : mutation }
}
