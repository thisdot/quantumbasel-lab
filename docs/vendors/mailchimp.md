# Mailchimp: what this app uses

A simplified excerpt of Mailchimp's Marketing API. In the lab, Mailchimp is a stand-in in `fakes/` (don't read it; what you can call is in `src/lab-interfaces.ts`). It behaves like the real API where it matters here and records every request.

## Audiences and members

Each merchant has one audience (list). A member is addressed by its **subscriber hash**: the MD5 of the lowercased email.

| Status | Meaning | Gets campaigns |
| --- | --- | --- |
| `subscribed` | Opted in | yes |
| `pending` | Double opt-in email sent, waiting for the person to confirm | no |
| `unsubscribed` | Opted out. The member stays in the audience with its unsubscribe date and reason. | no |
| `transactional` | Known contact who never opted in to marketing | no |
| `archived` | Removed with `DELETE`. Out of the audience, and its history is gone. | no |

## Endpoints

| Client method | HTTP | Notes |
| --- | --- | --- |
| `getMember(listId, email)` | `GET /lists/{list_id}/members/{hash}` | `undefined` if not found or archived |
| `setMember(listId, input)` | `PUT /lists/{list_id}/members/{hash}` | Add or update. `status_if_new` applies only when the member is new (or was archived). `status` changes an existing member. |
| `archiveMember(listId, email)` | `DELETE /lists/{list_id}/members/{hash}` | Archives. Archived members can be re-added with `PUT`, and they come back as brand-new members with `status_if_new`. **Any earlier unsubscribe is forgotten.** |
| `updateMemberTags(listId, email, tags)` | `POST /lists/{list_id}/members/{hash}/tags` | `[{ name, status: "active" \| "inactive" }]`. Tags you don't mention are left alone. 404 if the member doesn't exist. |

Merge fields (`FNAME`, `LNAME`, `STRIPE_ID`, `LAST_PAID_AT`, ...) are free-form strings per audience. `PUT` merges the fields you send into the member's existing ones.

### Consent

Mailchimp's terms of use only allow `subscribed` (or `pending`) for people who opted in to marketing. Contacts you know from purchases but who never opted in belong in the audience as `transactional`: they can receive order and shipping emails, never campaigns. Adding non-consenting contacts as subscribers can get the merchant's account suspended.

### Status changes

- `transactional` members can be set to `subscribed` directly.
- Recipients can unsubscribe themselves with the link in every campaign. The app isn't told; the member's status just becomes `unsubscribed`.
- Setting `status: "subscribed"` on a member who is `unsubscribed` fails with **400 Member In Compliance State**.
- Setting `status: "pending"` sends the member a confirmation email, every time. Mailchimp changes them to `subscribed` when they click the link.

## Rate limits and errors

- At most **10 simultaneous connections** per API key. Over the limit you get **429 Too Many Requests**. Don't count on a `Retry-After` header (the fake never sends one); back off and retry. A 429 means the request was not processed.
- 5xx errors are transient; retry them.
- 400s are not transient; retrying the same request gets the same answer. Adding a member whose email is malformed or looks made up (`test@test.com`, throwaway domains) fails with **400 Invalid Resource**: "... looks fake or invalid, please enter a real email address."
- In the lab, scenarios set the fake's limit per minute (60 in `npm run scenario`). Tests can force failures with `failNext(n, status)`.
