/**
 * Stripe Workflows can call custom actions that an app provides. When a
 * workflow step runs, Stripe sends the app a request and shows the result in
 * the workflow's run history. Simplified; see docs/vendors/stripe.md.
 */
export interface WorkflowActionRequest<TInput> {
  /** Unique per workflow step run. Stripe retries a failed call with the same id. */
  run_id: string;
  account: string;
  customer_id: string;
  input: TInput;
}

export type WorkflowActionResult =
  | { status: "succeeded"; output?: Record<string, string> }
  /** `message` is shown to the merchant in the Stripe Dashboard. */
  | { status: "failed"; error: { message: string } };
