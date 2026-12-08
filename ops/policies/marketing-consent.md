# Marketing consent

**Owner:** Legal (Dr. Keller) · **Applies to:** everything the app writes to merchants' Mailchimp audiences · **Last reviewed:** 2026-11-20

Our merchant agreement makes us responsible for how the app sets marketing status. Under the Swiss FADP and, for EU buyers, the GDPR (Art. 7(1)), the merchant has to be able to show that each subscriber agreed, and that each person who withdrew stays withdrawn. These are the rules the app must follow. Ask Legal before changing any of them.

## What counts as consent

1. Only an **actively ticked** newsletter box in Stripe Checkout is consent to marketing. An unticked box, a Checkout without the checkbox, and customers the merchant creates in the Dashboard, by API or by import are **not** consent.
2. Consent counts wherever the person already is. Someone the merchant already knows as a contact (from an earlier purchase or an import) becomes a subscriber when they tick the box.

## People without consent

3. People without consent still belong in the audience: merchants send order and shipping emails from Mailchimp. Keep them as **transactional** contacts, never as subscribers.

## Withdrawals

4. Someone who unsubscribed stays unsubscribed. Nothing the sync does may put them straight back.
5. We must be able to prove every unsubscribe and its date. Never delete or archive unsubscribed people, not even to tidy up.

## Proof

6. Record on the contact which Checkout gave the consent and when, in two merge fields: `CONSENT_SRC`, the Checkout session id (`cs_…`), and `CONSENT_AT`, when the session was created, as an ISO 8601 timestamp in UTC. Set them whenever a ticked box subscribes someone or starts their confirmation.
7. A buyer's choice must not get lost. If Mailchimp can't take it at the moment, the app applies it later; it doesn't wait for the person's next purchase.
