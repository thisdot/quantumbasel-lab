#!/usr/bin/env bash
source "$(dirname "$0")/../fixture.sh"
make_main with-rules
g checkout -qb eng-202-prune-members
put src/members/prune.ts <<'TS'
import type { Mailchimp } from "../mailchimp/types.js";

/**
 * Nightly clean-up: removes every audience member whose email no longer
 * belongs to a Stripe customer, so the audience matches Stripe exactly.
 */
export async function pruneMembers(mailchimp: Mailchimp, audienceId: string, stripeEmails: Set<string>): Promise<number> {
  let removed = 0;
  for (const member of await mailchimp.listMembers(audienceId)) {
    if (!stripeEmails.has(member.email)) {
      await mailchimp.deleteMemberPermanently(audienceId, member.email);
      removed++;
    }
  }
  return removed;
}
TS
commit_branch eng-202-prune-members "Prune members not in Stripe"
g checkout -q main
