# Other tickets: stakeholder answers

These tickets have no hidden suites. Use them for extra spec practice, for the spec-writing skill, or as a pair's second ticket.

## ENG-124 Make the processing queue faster (Reto, on-call)

| If asked... | Answer |
| --- | --- |
| Faster how? Measured how? | "On a sale day, no merchant's event waits more than 5 minutes because of another merchant's sale. On Black Friday one merchant's buyers waited 40 minutes behind another merchant's sale." |
| Order? | "Per customer, events must apply in the order that matters. A subscription change or a consent change must never be overtaken by an older event for the same customer." |
| One bad event? | "One poison event must never block the queue. Today a failing event goes to the back, which is fine, but it can't hold everything up." |
| Rate limits? | "Mailchimp allows 10 connections. Stay within that; backing off beats 429 storms." |
| Done when? | "Show me the black-friday scenario before and after: max wait per merchant, and the 429 count." |

## ENG-126 Stop queueing events we don't need (Reto)

| If asked... | Answer |
| --- | --- |
| Which events? | "Today we use `customer.*`, `checkout.session.completed` and `invoice.paid`. ENG-131 adds `customer.subscription.*`. Payment intents, charges, invoice drafts: drop them." |
| Anything we must never drop? | "Anything that touches consent or who gets email. When in doubt, queue it." |
| Test mode? | "Oh. Test-mode events go into the merchant's real audience today. When a merchant tests Checkout with their own email, they end up on their own newsletter. `livemode: false` must never reach Mailchimp." |
| Visibility? | "Count what we drop, by type. If we suddenly drop customer events, I want to know (that's ENG-121)." |
| Still return 200? | "Yes, always acknowledge, or Stripe retries for three days. Except a bad signature: that stays a 400." |

## ENG-129 Workflow action: subscribe customer in Mailchimp (Sandra, Product, with Legal)

| If asked... | Answer |
| --- | --- |
| Subscribe straight away? | (Legal) "A workflow can't prove the customer agreed. Use double opt-in: they get a confirmation email, unless they're already subscribed." |
| Already unsubscribed? | (Legal) "Same: double opt-in, never straight back to subscribed." |
| Retries? | "Stripe retries a failed step with the same run id. Running it twice must not send two confirmation emails." |
| Bad input? | "Validate the merchant's input when they save the workflow if we can, and again when it runs. Errors must be a sentence the merchant can act on, because it's shown in the Stripe Dashboard." |
| Customer has no email? | "Fail with a clear message, don't crash." |
| Tags? | "Optional: let the merchant add tags in the same step." |

## Not a ticket yet: email changes (if anyone asks)

When a customer changes their email in Stripe, the app adds a second Mailchimp member and leaves the old one subscribed. Customer Success: "Move them, don't duplicate them, and keep their status."
