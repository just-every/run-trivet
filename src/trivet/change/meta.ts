import type { Fields, Item, Mutation, Scope } from './types.ts'
import { check, date, integer, list, nativeId, object, oneOf, str } from './validate.ts'

export function meta(scope: Scope, item: Item, parent: string | null): { desired: Fields; mutation: Mutation | null } {
  const kind = oneOf(item.kind, ['campaign', 'adSet', 'ad'], 'Meta entity')
  const creating = item.action === 'create'
  const fields = item.fields
  const desired: Fields = {}
  const native: Fields = {}
  if (creating || item.action === 'edit') {
    const allowed = ['name']
    if (kind === 'campaign' && creating) allowed.push('specialAdCategories')
    if (kind === 'adSet') allowed.push('dailyBudgetMicros', 'targeting', 'startTime', 'endTime')
    if (kind === 'ad' && creating) allowed.push('creativeId')
    object(fields, 'Meta ' + kind, allowed)
    if (creating || fields.name !== undefined) desired.name = native.name = str(fields.name, 'name')
    if (kind === 'campaign' && creating) {
      check(list(fields.specialAdCategories, 'specialAdCategories').length === 0, 'Only an explicit empty specialAdCategories is supported')
      desired.specialAdCategories = native.special_ad_categories = []
      native.objective = 'OUTCOME_TRAFFIC'
      native.buying_type = 'AUCTION'
      native.is_adset_budget_sharing_enabled = false
    }
    if (kind === 'adSet') {
      if (creating || fields.dailyBudgetMicros !== undefined) {
        const currency = oneOf(scope.currency, ['USD', 'CAD', 'GBP', 'EUR', 'AUD'], 'Meta budget currency')
        const micros = integer(fields.dailyBudgetMicros, 'dailyBudgetMicros')
        check(micros % 10_000 === 0, currency + ' Meta budget must be a whole minor unit')
        desired.dailyBudgetMicros = micros
        native.daily_budget = String(micros / 10_000)
      }
      if (creating || fields.targeting !== undefined) {
        const targeting = object(fields.targeting, 'Meta targeting', ['countries', 'ageMin', 'ageMax'])
        const countries = list(targeting.countries, 'countries').map(code => str(code, 'country code', /^[A-Z]{2}$/))
        const ageMin = integer(targeting.ageMin, 'ageMin', 18, 65)
        const ageMax = integer(targeting.ageMax, 'ageMax', ageMin, 65)
        check(countries.length && new Set(countries).size === countries.length, 'Specify distinct targeting countries')
        desired.targeting = { countries, ageMin, ageMax }
        native.targeting = { geo_locations: { countries }, age_min: ageMin, age_max: ageMax }
      }
      if (fields.startTime !== undefined) desired.startTime = native.start_time = date(fields.startTime, 'startTime', true)
      if (fields.endTime !== undefined) desired.endTime = native.end_time = date(fields.endTime, 'endTime', true)
      if (typeof desired.startTime === 'string' && typeof desired.endTime === 'string') {
        check(desired.startTime < desired.endTime, 'Ad set dates are reversed')
      }
      if (creating) Object.assign(native, { campaign_id: parent, billing_event: 'IMPRESSIONS',
        optimization_goal: 'LINK_CLICKS', bid_strategy: 'LOWEST_COST_WITHOUT_CAP', destination_type: 'WEBSITE' })
    }
    if (kind === 'ad' && creating) {
      const id = nativeId(scope, 'ad', fields.creativeId)
      desired.creativeId = id
      native.creative = { creative_id: id }
      native.adset_id = parent
    }
  } else {
    object(fields, 'status fields', [])
  }

  if (creating || item.action !== 'edit') {
    desired.status = creating || item.action === 'pause' ? 'paused' : 'enabled'
    native.status = desired.status === 'paused' ? 'PAUSED' : 'ACTIVE'
  }
  check(Object.keys(desired).length, 'Meta change has no fields')
  const edge = kind === 'campaign' ? 'campaigns' : kind === 'adSet' ? 'adsets' : 'ads'
  const mutation: Mutation = { provider: 'meta', path: creating ? 'act_' + scope.account + '/' + edge : String(item.target), body: native }
  return { desired, mutation: item.parent && !parent ? null : mutation }
}
