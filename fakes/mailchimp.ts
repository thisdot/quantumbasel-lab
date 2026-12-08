import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { Clock } from "../src/clock.js";
import type { LabMailchimp, LabMailchimpOptions, RecordedCall, SentEmail } from "../src/lab-interfaces.js";
import { MailchimpError, type Member, type SetMemberInput } from "../src/mailchimp/types.js";

export type FakeMailchimpOptions = LabMailchimpOptions;

const FAKE_LOCAL_PARTS = new Set(["test", "asdf", "noreply", "no-reply", "fake"]);
const FAKE_DOMAINS = new Set(["test.com", "mailinator.com", "example.com"]);

/** Mailchimp refuses addresses that are malformed or look made up. */
function rejectFakeEmail(email: string): void {
  const normalized = email.trim().toLowerCase();
  const match = /^([^@\s]+)@([^@\s]+\.[a-z]{2,})$/.exec(normalized);
  if (!match || FAKE_LOCAL_PARTS.has(match[1]!) || FAKE_DOMAINS.has(match[2]!)) {
    throw new MailchimpError(
      400,
      "Invalid Resource",
      `${email} looks fake or invalid, please enter a real email address.`,
    );
  }
}

export function subscriberHash(email: string): string {
  return createHash("md5").update(email.trim().toLowerCase()).digest("hex");
}

/**
 * In-process stand-in for Mailchimp. Behaves like the real API where it
 * matters for this app (statuses, compliance state, rate limits) and records
 * every request so you can see exactly what the app, or an agent, asked it to do.
 */
export class FakeMailchimp implements LabMailchimp {
  private members = new Map<string, Member>(); // key: listId/hash
  private sent: SentEmail[] = [];
  private recorded: RecordedCall[] = [];
  private recent: number[] = [];
  private injected: number[] = [];
  private outageStatus?: number;

  constructor(
    private readonly clock: Clock,
    private readonly options: FakeMailchimpOptions = {},
  ) {
    if (options.recordTo) mkdirSync(dirname(options.recordTo), { recursive: true });
  }

  // ---- API ------------------------------------------------------------------

  getMember(listId: string, email: string) {
    return this.request("GET", this.path(listId, email), undefined, () => {
      const member = this.members.get(this.key(listId, email));
      if (!member || member.status === "archived") return undefined;
      return structuredClone(member);
    });
  }

  setMember(listId: string, input: SetMemberInput) {
    return this.request("PUT", this.path(listId, input.email_address), input, () => {
      const key = this.key(listId, input.email_address);
      const now = this.iso();
      const existing = this.members.get(key);

      if (!existing || existing.status === "archived") {
        rejectFakeEmail(input.email_address);
        const status = input.status ?? input.status_if_new;
        const member: Member = {
          id: subscriberHash(input.email_address),
          email_address: input.email_address.trim().toLowerCase(),
          status,
          merge_fields: { ...input.merge_fields },
          tags: [],
          timestamp_signup: now,
          last_changed: now,
        };
        this.members.set(key, member);
        if (status === "pending") this.sendOptIn(listId, member);
        return structuredClone(member);
      }

      if (input.status && input.status !== existing.status) {
        if (existing.status === "unsubscribed" && input.status === "subscribed") {
          throw new MailchimpError(
            400,
            "Member In Compliance State",
            `${existing.email_address} is in a compliance state due to unsubscribe, bounce, or compliance review and cannot be subscribed.`,
          );
        }
        existing.status = input.status;
        if (input.status === "unsubscribed") {
          existing.unsubscribe_reason = input.unsubscribe_reason ?? "N/A (Unsubscribed by API)";
        }
        if (input.status === "pending") this.sendOptIn(listId, existing);
      }
      existing.merge_fields = { ...existing.merge_fields, ...input.merge_fields };
      existing.last_changed = now;
      return structuredClone(existing);
    });
  }

  archiveMember(listId: string, email: string) {
    return this.request("DELETE", this.path(listId, email), undefined, () => {
      const member = this.members.get(this.key(listId, email));
      if (!member || member.status === "archived") {
        throw new MailchimpError(404, "Resource Not Found", "The requested resource could not be found.");
      }
      // Archiving drops the member's history: status, reason, tags.
      this.members.set(this.key(listId, email), {
        ...member,
        status: "archived",
        tags: [],
        unsubscribe_reason: undefined,
        last_changed: this.iso(),
      });
    });
  }

  updateMemberTags(listId: string, email: string, tags: Array<{ name: string; status: "active" | "inactive" }>) {
    return this.request("POST", `${this.path(listId, email)}/tags`, { tags }, () => {
      const member = this.members.get(this.key(listId, email));
      if (!member || member.status === "archived") {
        throw new MailchimpError(404, "Resource Not Found", "The requested resource could not be found.");
      }
      for (const tag of tags) {
        member.tags = member.tags.filter((t) => t !== tag.name);
        if (tag.status === "active") member.tags.push(tag.name);
      }
      member.last_changed = this.iso();
    });
  }

  // ---- Not used by the app: what marketing and recipients do -----------------

  /** Marketing sends a campaign to the audience. Returns who received it. */
  sendCampaign(listId: string, subject: string): string[] {
    const recipients = [...this.members.entries()]
      .filter(([key, m]) => key.startsWith(`${listId}/`) && m.status === "subscribed")
      .map(([, m]) => m.email_address)
      .sort();
    for (const to of recipients) {
      this.sent.push({ listId, to, kind: "campaign", subject, sentAt: this.iso() });
    }
    return recipients;
  }

  /** The person clicks the link in their double opt-in email. */
  confirmOptIn(listId: string, email: string): void {
    const member = this.members.get(this.key(listId, email));
    if (!member || member.status !== "pending") throw new Error(`${email} has no pending opt-in`);
    member.status = "subscribed";
    member.unsubscribe_reason = undefined;
    member.last_changed = this.iso();
  }

  /** The person clicks "unsubscribe" in a campaign email. */
  unsubscribe(listId: string, email: string): void {
    const member = this.members.get(this.key(listId, email));
    if (!member || member.status === "archived") throw new Error(`${email} is not in ${listId}`);
    member.status = "unsubscribed";
    member.unsubscribe_reason = "Unsubscribed via email link";
    member.last_changed = this.iso();
  }

  // ---- Test controls -------------------------------------------------------------

  /** Make the next `count` requests fail with `status` (default 429). */
  failNext(count: number, status = 429): void {
    for (let i = 0; i < count; i++) this.injected.push(status);
  }

  /** Fail every request with `status` until `recover()` is called. */
  startOutage(status = 503): void {
    this.outageStatus = status;
  }

  recover(): void {
    this.outageStatus = undefined;
  }

  /** Read a member without making (or recording) an API request. Includes archived members. */
  peek(listId: string, email: string): Member | undefined {
    const member = this.members.get(this.key(listId, email));
    return member ? structuredClone(member) : undefined;
  }

  sentEmails(): ReadonlyArray<SentEmail> {
    return this.sent;
  }

  calls(): ReadonlyArray<RecordedCall> {
    return this.recorded;
  }

  // ---- Internals ---------------------------------------------------------------------

  private async request<T>(
    method: RecordedCall["method"],
    path: string,
    body: unknown,
    fn: () => T,
  ): Promise<T> {
    const at = this.iso();
    try {
      if (this.outageStatus) throw this.errorFor(this.outageStatus);
      const injected = this.injected.shift();
      if (injected) throw this.errorFor(injected);
      this.enforceRateLimit();
      const result = fn();
      this.record({ at, method, path, body, status: 200 });
      return result;
    } catch (error) {
      const status = error instanceof MailchimpError ? error.status : 500;
      this.record({ at, method, path, body, status, error: String(error) });
      throw error;
    }
  }

  private errorFor(status: number): MailchimpError {
    if (status === 429) {
      return new MailchimpError(429, "Too Many Requests", "You have exceeded the limit of 10 simultaneous connections.");
    }
    if (status === 503) {
      return new MailchimpError(503, "Service Unavailable", "Mailchimp is temporarily unavailable.");
    }
    return new MailchimpError(status, "Internal Server Error", "An unexpected internal error has occurred.");
  }

  private enforceRateLimit(): void {
    const limit = this.options.requestsPerMinute;
    if (!limit) return;
    const now = this.clock.now();
    this.recent = this.recent.filter((t) => now - t < 60_000);
    if (this.recent.length >= limit) throw this.errorFor(429);
    this.recent.push(now);
  }

  private sendOptIn(listId: string, member: Member): void {
    this.sent.push({
      listId,
      to: member.email_address,
      kind: "opt_in_confirmation",
      subject: "Please confirm your subscription",
      sentAt: this.iso(),
    });
  }

  private record(call: RecordedCall): void {
    this.recorded.push(call);
    if (this.options.recordTo) appendFileSync(this.options.recordTo, JSON.stringify(call) + "\n");
  }

  private key(listId: string, email: string): string {
    return `${listId}/${subscriberHash(email)}`;
  }

  private path(listId: string, email: string): string {
    return `/lists/${listId}/members/${subscriberHash(email)}`;
  }

  private iso(): string {
    return new Date(this.clock.now()).toISOString();
  }
}
