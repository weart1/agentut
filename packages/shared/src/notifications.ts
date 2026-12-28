export type Channel3 = 'yes' | 'optional' | 'no' | 'delayed' | 'digest';
export interface NotificationRule { event: string; title: string; group: 'approvals' | 'messages' | 'billing' | 'security' | 'activity'; push: Channel3; email: Channel3; canDisable: boolean }
/** "Notifications" table from tab 7. Security and charge notices cannot be turned off completely. */
export const NOTIFICATIONS: NotificationRule[] = [
  { event: 'approval.requested', title: 'An agent needs your approval', group: 'approvals', push: 'yes', email: 'delayed', canDisable: true },
  { event: 'run.completed', title: 'A task is ready', group: 'activity', push: 'optional', email: 'no', canDisable: true },
  { event: 'run.failed', title: 'An agent did not finish', group: 'activity', push: 'yes', email: 'no', canDisable: true },
  { event: 'limit.reached', title: 'Spending limit', group: 'billing', push: 'yes', email: 'yes', canDisable: false },
  { event: 'renewal.soon', title: 'A subscription renews soon', group: 'billing', push: 'no', email: 'yes', canDisable: false },
  { event: 'payment.failed', title: 'A payment did not go through', group: 'billing', push: 'yes', email: 'yes', canDisable: false },
  { event: 'price.change', title: 'A price is going to change', group: 'billing', push: 'no', email: 'yes', canDisable: false },
  { event: 'receipt', title: 'Receipt', group: 'billing', push: 'no', email: 'yes', canDisable: false },
  { event: 'refund', title: 'Refund', group: 'billing', push: 'yes', email: 'yes', canDisable: false },
  { event: 'login.new_device', title: 'New sign-in', group: 'security', push: 'yes', email: 'yes', canDisable: false },
  { event: 'account.recovery', title: 'Account recovery requested', group: 'security', push: 'yes', email: 'yes', canDisable: false },
  { event: 'account.changed', title: 'Your account changed', group: 'security', push: 'yes', email: 'yes', canDisable: false },
  { event: 'data.accessed', title: 'Agentut staff opened your data', group: 'security', push: 'yes', email: 'yes', canDisable: false },
  { event: 'update.new_access', title: 'An update asks for new access', group: 'approvals', push: 'yes', email: 'yes', canDisable: true },
  { event: 'connection.expiring', title: 'A connection expires soon', group: 'activity', push: 'yes', email: 'yes', canDisable: true },
  { event: 'agent.server', title: 'Your server', group: 'activity', push: 'yes', email: 'yes', canDisable: false },
  { event: 'review.decision', title: 'Review decision', group: 'activity', push: 'yes', email: 'yes', canDisable: true },
  { event: 'sale', title: 'New sale', group: 'billing', push: 'optional', email: 'digest', canDisable: true },
  { event: 'payout', title: 'Payout', group: 'billing', push: 'yes', email: 'yes', canDisable: false },
  { event: 'payout.details_changed', title: 'Payout details changed', group: 'security', push: 'yes', email: 'yes', canDisable: false },
  { event: 'commission.change', title: 'Your commission is going to change', group: 'billing', push: 'yes', email: 'yes', canDisable: false },
  { event: 'award.at_risk', title: 'An award is at risk', group: 'activity', push: 'no', email: 'yes', canDisable: true },
  { event: 'security.incident', title: 'Security notice', group: 'security', push: 'yes', email: 'yes', canDisable: false },
  { event: 'message.new', title: 'New message', group: 'messages', push: 'yes', email: 'delayed', canDisable: true },
  { event: 'message.reminder', title: 'Reply due soon', group: 'messages', push: 'yes', email: 'yes', canDisable: true },
  { event: 'case.update', title: 'Your request was updated', group: 'messages', push: 'yes', email: 'yes', canDisable: true },
  { event: 'org.request', title: 'A request needs a decision', group: 'approvals', push: 'yes', email: 'yes', canDisable: true },
  { event: 'org.invite', title: 'Company invitation', group: 'activity', push: 'no', email: 'yes', canDisable: false },
  { event: 'demand.available', title: 'An agent you asked for is here', group: 'activity', push: 'no', email: 'yes', canDisable: true },
  { event: 'withdrawal.received', title: 'We received your withdrawal', group: 'billing', push: 'yes', email: 'yes', canDisable: false },
  { event: 'document.changed', title: 'Our terms are changing', group: 'security', push: 'no', email: 'yes', canDisable: false },
  { event: 'status.incident', title: 'Service status', group: 'activity', push: 'no', email: 'yes', canDisable: true },
];
export const NOTIFICATION_MAP = new Map(NOTIFICATIONS.map((n) => [n.event, n]));
/** What a locked screen may show: never the text, the amount or a name. */
export const LOCK_SCREEN: Record<NotificationRule['group'], string> = {
  approvals: 'An agent is waiting for your decision', messages: 'You have a new message', billing: 'There is news about your billing', security: 'Important security notice', activity: 'There is news about your agents',
};
