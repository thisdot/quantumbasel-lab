---
id: ENG-126
title: Stop queueing events we don't need
status: ready
type: improvement
reporter: Engineering (Reto)
created: 2026-12-02
---

We queue every Stripe event. One purchase sends us five to nine events and we use one or two of them. On Black Friday that was 6,000 events for 1,200 orders. Filter events before they go on the queue.
