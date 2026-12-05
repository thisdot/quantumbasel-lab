import type { Connections } from "../connections.js";
import type { MailchimpApi } from "../mailchimp/types.js";
import type { Logger } from "../observability/logger.js";
import type { StripeApi } from "../stripe/types.js";
import type { WorkflowActionRequest, WorkflowActionResult } from "./types.js";

/** Workflow action "Add Mailchimp tags": tags the customer's audience member. */
export async function addTagsAction(
  request: WorkflowActionRequest<{ tags: string }>,
  deps: {
    stripe: Pick<StripeApi, "retrieveCustomer">;
    mailchimp: MailchimpApi;
    connections: Connections;
    logger: Logger;
  },
): Promise<WorkflowActionResult> {
  const connection = deps.connections.forAccount(request.account);
  if (!connection) {
    return { status: "failed", error: { message: "Connect Mailchimp in the app settings first." } };
  }

  const customer = await deps.stripe.retrieveCustomer(request.account, request.customer_id);
  if (!customer?.email) {
    return { status: "failed", error: { message: "This customer has no email address." } };
  }

  const tags = request.input.tags
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);

  const member = await deps.mailchimp.getMember(connection.mailchimpListId, customer.email);
  if (!member) {
    return { status: "failed", error: { message: `${customer.email} is not in your Mailchimp audience.` } };
  }

  await deps.mailchimp.updateMemberTags(
    connection.mailchimpListId,
    customer.email,
    tags.map((name) => ({ name, status: "active" })),
  );
  deps.logger.info("workflow.add_tags.succeeded", { runId: request.run_id, tags });
  return { status: "succeeded", output: { tags: tags.join(", ") } };
}
