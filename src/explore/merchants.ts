import type { Connection } from "../connections.js";
import { BIKES, COFFEE, PHARMACY } from "../lab-environment.js";
import { UsageError } from "./args.js";

/** Short names for the lab's three merchants, for --merchant. */
export const MERCHANTS: ReadonlyArray<{ name: string; connection: Connection }> = [
  { name: "coffee", connection: COFFEE },
  { name: "bikes", connection: BIKES },
  { name: "pharmacy", connection: PHARMACY },
];

/** A merchant by short name or Stripe account id. Default: coffee. */
export function merchant(nameOrAccount: string | undefined): { name: string; connection: Connection } {
  if (nameOrAccount === undefined) return MERCHANTS[0]!;
  if (nameOrAccount === "unconnected" || nameOrAccount === UNCONNECTED_ACCOUNT) return UNCONNECTED;
  const found = MERCHANTS.find((m) => m.name === nameOrAccount || m.connection.stripeAccount === nameOrAccount);
  if (!found) {
    throw new UsageError(`Unknown merchant "${nameOrAccount}". Use ${MERCHANTS.map((m) => m.name).join(", ")}, unconnected, or a Stripe account id.`);
  }
  return found;
}

/**
 * An account the app has no connection for, to see what the app does with
 * events from a merchant that never installed it (or uninstalled it).
 */
export const UNCONNECTED_ACCOUNT = "acct_not_connected";

const UNCONNECTED: { name: string; connection: Connection } = {
  name: "unconnected",
  connection: { stripeAccount: UNCONNECTED_ACCOUNT, merchantName: "(not connected)", mailchimpListId: "", industry: "retail" },
};

/** A merchant with a Mailchimp audience: not the unconnected account. */
export function audienceMerchant(nameOrAccount: string | undefined): { name: string; connection: Connection } {
  const found = merchant(nameOrAccount);
  if (!found.connection.mailchimpListId) throw new UsageError("The unconnected account has no Mailchimp audience. Choose coffee, bikes or pharmacy.");
  return found;
}
