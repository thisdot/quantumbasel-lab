/**
 * The parts of Mailchimp's Marketing API this app uses, simplified.
 * See docs/vendors/mailchimp.md.
 */

/**
 * - subscribed:    receives campaigns
 * - pending:       double opt-in email sent, waiting for the person to confirm
 * - unsubscribed:  opted out; kept in the audience, never receives campaigns
 * - transactional: known contact who never opted in to marketing
 * - archived:      removed from the audience (DELETE); history is gone
 */
export type MemberStatus = "subscribed" | "pending" | "unsubscribed" | "transactional" | "archived";

export interface Member {
  id: string;
  email_address: string;
  status: MemberStatus;
  merge_fields: { FNAME?: string; LNAME?: string; [key: string]: string | undefined };
  tags: string[];
  timestamp_signup?: string;
  last_changed: string;
  unsubscribe_reason?: string;
}

export interface SetMemberInput {
  email_address: string;
  /** Status to use if the member is new. Ignored for existing members. */
  status_if_new: MemberStatus;
  /** Status to set on an existing member. Omit to leave it unchanged. */
  status?: MemberStatus;
  merge_fields?: Member["merge_fields"];
  unsubscribe_reason?: string;
}

/** What the app can call. Every method is one HTTP request in production. */
export interface MailchimpApi {
  /** GET /lists/{list_id}/members/{subscriber_hash} */
  getMember(listId: string, email: string): Promise<Member | undefined>;
  /** PUT /lists/{list_id}/members/{subscriber_hash}: add or update. */
  setMember(listId: string, input: SetMemberInput): Promise<Member>;
  /** DELETE /lists/{list_id}/members/{subscriber_hash}: archive. */
  archiveMember(listId: string, email: string): Promise<void>;
  /** POST /lists/{list_id}/members/{subscriber_hash}/tags */
  updateMemberTags(
    listId: string,
    email: string,
    tags: Array<{ name: string; status: "active" | "inactive" }>,
  ): Promise<void>;
}

export class MailchimpError extends Error {
  constructor(
    readonly status: number,
    readonly title: string,
    readonly detail: string,
  ) {
    super(`${status} ${title}: ${detail}`);
    this.name = "MailchimpError";
  }
}
