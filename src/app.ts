import { MINUTE, type Clock } from "./clock.js";
import type { Connections } from "./connections.js";
import type { MailchimpApi } from "./mailchimp/types.js";
import { JobQueue } from "./jobs.js";
import { createAlertSink, type AlertSink } from "./observability/alerts.js";
import { createLogger, type Logger } from "./observability/logger.js";
import { Metrics } from "./observability/metrics.js";
import { EventQueue } from "./queue/event-queue.js";
import { processBatch } from "./queue/worker.js";
import type { StripeApi, WebhookRequest, WebhookResponse } from "./stripe/types.js";
import { handleStripeWebhook } from "./webhooks/stripe-webhook.js";
import { addTagsAction } from "./workflows/add-tags-action.js";
import type { WorkflowActionRequest, WorkflowActionResult } from "./workflows/types.js";

export interface AppDeps {
  clock: Clock;
  stripe: StripeApi;
  mailchimp: MailchimpApi;
  connections: Connections;
  /** The webhook endpoint's signing secret (whsec_…). */
  webhookSecret: string;
  logger?: Logger;
  metrics?: Metrics;
  alerts?: AlertSink;
}

export interface App {
  /** POST /webhooks/stripe */
  handleStripeWebhook(request: WebhookRequest): Promise<WebhookResponse>;
  /** Custom actions offered to Stripe Workflows, by action name. */
  workflowActions: {
    add_tags(request: WorkflowActionRequest<{ tags: string }>): Promise<WorkflowActionResult>;
  };
  /** Run scheduled jobs that are due. Production calls this every minute. */
  runDueJobs(): Promise<number>;
  queue: EventQueue;
  jobs: JobQueue;
  logger: Logger;
  metrics: Metrics;
  alerts: AlertSink;
}

/**
 * Wires the service together. Keep this signature: the tests, the scenario
 * runner and the lab tooling all start the app through it.
 */
export function createApp(deps: AppDeps): App {
  const logger = deps.logger ?? createLogger(deps.clock);
  const metrics = deps.metrics ?? new Metrics();
  const alerts = deps.alerts ?? createAlertSink(deps.clock);
  const queue = new EventQueue();
  const jobs = new JobQueue(deps.clock, logger);
  const syncDeps = { mailchimp: deps.mailchimp, logger, metrics };

  jobs.every("process-queue", MINUTE, async () => {
    await processBatch({ ...syncDeps, queue, connections: deps.connections });
  });

  return {
    handleStripeWebhook: (request) =>
      handleStripeWebhook(request, {
        clock: deps.clock,
        queue,
        connections: deps.connections,
        webhookSecret: deps.webhookSecret,
        logger,
        metrics,
      }),
    workflowActions: {
      add_tags: (request) =>
        addTagsAction(request, {
          stripe: deps.stripe,
          mailchimp: deps.mailchimp,
          connections: deps.connections,
          logger,
        }),
    },
    runDueJobs: () => jobs.runDue(),
    queue,
    jobs,
    logger,
    metrics,
    alerts,
  };
}
