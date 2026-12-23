# Stop an ad yourself

You can stop any ad that was bought through Trivet, without your agent. It also works while agents are paused. Pausing agents alone does not stop an ad: it goes on running and costing money.

## Stop it

1. Open **Campaigns**, find the ad by its name or its words, and press **Stop this ad** there. The page Trivet opens with says which ads can run and leads there. **Agents** lists the ads that are not stopped under the pause button, and a mail about an ad that turned up links straight to its stop.
2. Check the page. It names the ad, what it had spent by the last read and when that was, and how much can still be charged.
3. Press **Stop this ad now**.

Any active owner or administrator of Trivet can do it. A stop is final. The ad can only be bought anew.

## What the page says afterwards

| The page says | What it means |
| --- | --- |
| **This ad is stopped** | The network said so. It can still charge for what ran before. If a later answer says otherwise, the page goes back to **This ad may still be running**, and Trivet stops the ad again. |
| **Stopping this ad** | The stop is on its way. The page looks again by itself. |
| **This ad may still be running** | The network did not answer, refused, or could not be read. The page gives the reason of the last try. |

In the last case, stop the ad at the ad company it was bought from. The page says how to find it there and what to tell that company if you cannot sign in. Trivet knows only the address it sends to, so write down now where you sign in there, before you need it.

Trivet sends the stop again every hour, also while agents are paused, until a read says stopped. For that it has to be running: on your own computer, leave it on. **Try again now** does it at once. If mail is set up, whoever pressed first gets one mail when the ad may still be running at the next hour, and one when it is stopped, unless the page already told them.

A purchase whose answer was lost can be stopped too. Trivet stops it as soon as the network names it. If the network refuses the purchase, there is no ad, and the stop ends with it.

Pressing twice does no harm. If your agent changes the same ad in that moment, the stop stays.

## What your agent sees

- `trivet.campaign.read` returns `stoppedByPerson` with `role`, `at`, `confirmed` and `says`, for one `id` and in the list. The stop is also saved as a decision on the campaign.
- `change`, `pause` and `resume` of that ad are refused, with `stopped_by`.
- A new purchase with the same campaign tag, the same name, or the same words for the same page is refused with `stopped_by_person`, also where company policy lets agents buy alone. Nothing is bought. The answer has the `url` where a person can allow it: **Allow agents to buy a new copy** on the page of the stopped ad. Whoever stopped the ad can press it, and so can the owner.
- Where company policy asks for a yes, the approval page says that a person stopped this ad. A yes from the person who stopped it, or from the owner, buys the copy. A request that already waited when the ad was stopped can no longer buy it: a yes ends it with `approval_evidence_changed`, and you ask again.
- If a person stopped more than one ad that a purchase would copy, each of them needs a yes of its own.

## What it does not cover

Only ads that were bought through Trivet are listed here. Ads you bought at Google, Meta, Microsoft or another network directly are not, so stop those there. An ad that was bought before Trivet was connected to another network can no longer be stopped from here either. Its page says so.

The stop has been tried with a simulated ad network, not yet with a real one.
