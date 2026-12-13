import type { Fields, Item, Kind, Mutation, Ref, Scope } from './types.ts'
import { responsive } from './creative.ts'
import { check, date, integer, object, oneOf, ref, str } from './validate.ts'

const operations: Partial<Record<Kind, string>> = {
  budget: 'campaignBudgetOperation',
  campaign: 'campaignOperation',
  adGroup: 'adGroupOperation',
  keyword: 'adGroupCriterionOperation',
  negative: 'campaignCriterionOperation',
  ad: 'adGroupAdOperation',
}

export function google(scope: Scope, item: Item, parent: string | null,
  resolve: (reference: Ref, kind: Kind) => string | null): { desired: Fields; mutation: Mutation | null } {
  const operation = operations[item.kind]
  check(operation, 'Unsupported Google entity ' + item.kind)
  const creating = item.action === 'create'
  const desired: Fields = {}
  let native: Fields = {}
  let ready = !item.parent || !!parent

  if (item.action !== 'create' && item.action !== 'edit') {
    object(item.fields, 'status fields', [])
    check(['campaign', 'adGroup', 'ad'].includes(item.kind), 'Unsupported Google status change')
    desired.status = item.action === 'pause' ? 'paused' : 'enabled'
    native.status = desired.status === 'paused' ? 'PAUSED' : 'ENABLED'
  } else if (item.kind === 'budget') {
    const fields = object(item.fields, 'Google budget', creating ? ['name', 'amountMicros', 'shared'] : ['amountMicros'])
    desired.amountMicros = integer(fields.amountMicros, 'amountMicros')
    native.amountMicros = String(desired.amountMicros)
    if (creating) {
      check(typeof fields.shared === 'boolean', 'Expected explicit shared budget setting')
      desired.name = native.name = str(fields.name, 'name')
      desired.shared = native.explicitlyShared = fields.shared
      native.deliveryMethod = 'STANDARD'
    }
  } else if (item.kind === 'campaign' || item.kind === 'adGroup') {
    const campaign = item.kind === 'campaign'
    const allowed = campaign ? ['name', 'startDate', 'endDate'] : ['name', 'cpcBidMicros']
    const fields = object(item.fields, 'Google ' + item.kind,
      creating && campaign ? [...allowed, 'budget', 'euPoliticalAdvertising'] : allowed)
    if (creating || fields.name !== undefined) desired.name = native.name = str(fields.name, 'name')
    for (const key of ['startDate', 'endDate']) {
      if (fields[key] !== undefined) {
        const day = date(fields[key], key)
        desired[key] = day
        native[key + 'Time'] = day + (key === 'startDate' ? ' 00:00:00' : ' 23:59:59')
      }
    }
    if (typeof desired.startDate === 'string' && typeof desired.endDate === 'string') {
      check(desired.startDate <= desired.endDate, 'Campaign dates are reversed')
    }
    if (!campaign && (creating || fields.cpcBidMicros !== undefined)) {
      desired.cpcBidMicros = integer(fields.cpcBidMicros, 'cpcBidMicros')
      native.cpcBidMicros = String(desired.cpcBidMicros)
    }
    if (creating) {
      desired.status = 'paused'
      native.status = 'PAUSED'
      if (campaign) {
        const budget = resolve(ref(fields.budget), 'budget')
        check(typeof fields.euPoliticalAdvertising === 'boolean', 'Expected an EU political advertising declaration')
        desired.budget = budget ?? fields.budget
        desired.euPoliticalAdvertising = fields.euPoliticalAdvertising
        ready = !!budget
        Object.assign(native, {
          campaignBudget: budget, advertisingChannelType: 'SEARCH', manualCpc: {},
          networkSettings: { targetGoogleSearch: true, targetSearchNetwork: false, targetContentNetwork: false },
          containsEuPoliticalAdvertising: fields.euPoliticalAdvertising
            ? 'CONTAINS_EU_POLITICAL_ADVERTISING' : 'DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING',
        })
      } else {
        native.campaign = parent
        native.type = 'SEARCH_STANDARD'
      }
    }
  } else if (item.kind === 'ad') {
    check(creating, 'Google responsive ad text changes require a new ad')
    const fields = object(item.fields, 'Google responsive ad', ['headlines', 'descriptions', 'finalUrl'])
    const ad = responsive(fields.headlines, fields.descriptions, fields.finalUrl)
    Object.assign(desired, ad, { status: 'paused' })
    native = { adGroup: parent, status: 'PAUSED', ad: {
      finalUrls: [ad.finalUrl], responsiveSearchAd: {
        headlines: ad.headlines.map(text => ({ text })),
        descriptions: ad.descriptions.map(text => ({ text })),
      },
    } }
  } else {
    check(creating, 'Google keyword changes require a new criterion')
    const fields = object(item.fields, 'Google criterion', ['text', 'matchType'])
    const keyword = { text: str(fields.text, 'keyword text'), matchType: oneOf(fields.matchType, ['EXACT', 'PHRASE', 'BROAD'], 'matchType') }
    check(keyword.text.length <= 80 && keyword.text.trim().split(/\s+/).length <= 10, 'Invalid keyword length')
    Object.assign(desired, keyword, { negative: item.kind === 'negative' })
    native = item.kind === 'negative' ? { campaign: parent, negative: true, keyword } : { adGroup: parent, keyword }
  }

  check(Object.keys(desired).length, 'Google change has no fields')
  const write: Fields = creating ? { create: native } : {
    update: { resourceName: item.target, ...native }, updateMask: Object.keys(native).join(','),
  }
  const mutation: Mutation = { provider: 'google', path: 'customers/' + scope.account + '/googleAds:mutate',
    body: { mutateOperations: [{ [operation]: write }], partialFailure: false } }
  return { desired, mutation: ready ? mutation : null }
}
