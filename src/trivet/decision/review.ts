import { quote } from '../quote.ts'
import { choices, type Choice, type Comparison, type Report } from '../model.ts'

// A name comes from the ad account. Quoted, it cannot read as part of Trivet's own advice.
// Between letters or pictures a joiner is spelling, as in Persian names and many emoji, so it stays as typed.
const joiner = /(?<=[\p{L}\p{M}\p{Extended_Pictographic}\ufe0f])\\u200([cd])(?=[\p{L}\p{M}\p{Extended_Pictographic}])/gu
export const named = ({ name, campaign }: Comparison) =>
  quote(name || campaign).replace(joiner, (_, kind) => kind === 'c' ? '\u200c' : '\u200d')

export interface ReviewInput {
  calls: { campaign: string; choice: string }[]
  reasons: string
  revisit: string
}

// One call per compared campaign, with reasons and a revisit on or after the sales cutoff.
// The person form and the agent door both save their decision through this.
export function applyReview(report: Report, input: ReviewInput): Report {
  const { revisit } = input
  if (!/^\d{4}-\d\d-\d\d$/.test(revisit) || !Number.isFinite(Date.parse(revisit)) ||
      new Date(revisit).toISOString().slice(0,10) !== revisit || revisit < report.period.asOf)
    throw Error('Choose a valid revisit date on or after the sales cutoff.')
  const reasons = input.reasons.trim()
  if (!reasons || reasons.length > 3000 || reasons.includes('\0')) throw Error('Give your reasons in 3,000 characters or fewer.')
  const given = new Map(input.calls.map(call => [call.campaign, call.choice]))
  const campaigns = new Set(report.campaigns.map(c => c.campaign))
  if (given.size !== input.calls.length || input.calls.some(call => !campaigns.has(call.campaign)))
    throw Error('Choose one decision for each compared campaign.')
  const calls = report.campaigns.map(({ campaign }) => {
    const choice = given.get(campaign) as Choice
    if (!choices.includes(choice)) throw Error('Choose a decision for every campaign.')
    return { campaign, choice }
  })
  const phrases = calls.map(({ choice }, i) => {
    const name = named(report.campaigns[i])
    if (choice === 'Collect better data') return 'Collect better data on ' + name
    if (choice === 'Bounded experiment') return 'Propose a bounded experiment for ' + name
    return choice + ' ' + name
  })
  const recommendation = phrases.length <= 3 ? phrases.join('. ') + '.' :
    choices.map(choice => [choice, calls.filter(call => call.choice === choice).length] as const)
      .filter(([, count]) => count).map(([name, count]) => name + ' (' + count + ')').join(' · ')
  return { ...report, revisit, recommendation, review: { calls, reasons } }
}
