#!/usr/bin/env bash
# A ticket and a stub intent and spec, so the prompts have something to point at.
set -euo pipefail
mkdir -p tickets intent/ENG-131
cat > tickets/ENG-131-subscription-status-tags.md <<'END_OF_FILE'
---
id: ENG-131
title: Tag members with their subscription status
status: ready
type: feature
reporter: Product (Sandra)
created: 2026-12-03
links: [ops/support/SUP-4490.md]
---

More and more merchants sell subscriptions through Stripe. Their marketing teams want to email trial users before the trial ends, win back people who canceled, and stop sending "join the club" campaigns to people who are already in it.

Merchants asking for this already build their Mailchimp segments on these tags: `trialing`, `active`, `past-due`, `canceled`. Keep each member's tag in step with their Stripe subscription.
END_OF_FILE
cat > intent/ENG-131/intent.md <<'END_OF_FILE'
# ENG-131 intent

## Problem
Merchants can't segment by subscription status.

## Proposed outcome
Each member carries one tag for their subscription status.
END_OF_FILE
cat > intent/ENG-131/spec.md <<'END_OF_FILE'
# ENG-131 spec

## Requirements
One status tag per member: trialing, active, past-due, canceled or paused.

## Acceptance criteria
- A trialing subscription that renews ends with only the active tag.
END_OF_FILE
