/** Role matrices from tabs 4, 5 and 6. A right that is missing here does not exist. */
export type OrgRole = 'owner' | 'admin' | 'finance' | 'manager' | 'employee' | 'auditor';
export type OrgRight = 'buy' | 'assign' | 'connect' | 'approve' | 'limits' | 'invoices' | 'audit' | 'security' | 'delete_org';
export type OrgLevel = 'all' | 'within_limit' | 'request' | 'department' | 'own' | 'payments' | 'spend' | 'read' | 'none';

export const ORG_MATRIX: Record<OrgRight, Record<OrgRole, OrgLevel>> = {
  buy: { owner: 'all', admin: 'all', finance: 'none', manager: 'within_limit', employee: 'request', auditor: 'none' },
  assign: { owner: 'all', admin: 'all', finance: 'none', manager: 'department', employee: 'none', auditor: 'none' },
  connect: { owner: 'all', admin: 'all', finance: 'none', manager: 'none', employee: 'none', auditor: 'none' },
  approve: { owner: 'all', admin: 'all', finance: 'payments', manager: 'department', employee: 'own', auditor: 'none' },
  limits: { owner: 'all', admin: 'all', finance: 'all', manager: 'none', employee: 'none', auditor: 'none' },
  invoices: { owner: 'all', admin: 'none', finance: 'all', manager: 'none', employee: 'none', auditor: 'read' },
  audit: { owner: 'all', admin: 'all', finance: 'spend', manager: 'department', employee: 'own', auditor: 'all' },
  security: { owner: 'all', admin: 'all', finance: 'none', manager: 'none', employee: 'none', auditor: 'read' },
  delete_org: { owner: 'all', admin: 'none', finance: 'none', manager: 'none', employee: 'none', auditor: 'none' },
};
export const ORG_ROLES: OrgRole[] = ['owner', 'admin', 'finance', 'manager', 'employee', 'auditor'];
export const ORG_ROLE_NAMES: Record<OrgRole, string> = { owner: 'Owner', admin: 'Admin', finance: 'Finance', manager: 'Department lead', employee: 'Employee', auditor: 'Auditor' };

/** A custom role starts from a base role and may only lose rights, never gain them. */
export function orgLevel(role: OrgRole, right: OrgRight, custom?: Partial<Record<OrgRight, OrgLevel>> | null): OrgLevel {
  const base = ORG_MATRIX[right]?.[role] ?? 'none';
  if (base === 'none') return 'none';
  const override = custom?.[right];
  return override === 'none' || override === 'read' ? override : base;
}

export type SupplierRole = 'owner' | 'developer' | 'marketer' | 'support' | 'finance';
export type SupplierRight = 'code' | 'release' | 'listing' | 'price' | 'reply' | 'withdraw' | 'delete_agent' | 'team' | 'view';
export type SupplierLevel = 'yes' | 'with_permission' | 'suggest' | 'no';
export const SUPPLIER_MATRIX: Record<SupplierRight, Record<SupplierRole, SupplierLevel>> = {
  code: { owner: 'yes', developer: 'yes', marketer: 'no', support: 'no', finance: 'no' },
  release: { owner: 'yes', developer: 'with_permission', marketer: 'no', support: 'no', finance: 'no' },
  listing: { owner: 'yes', developer: 'no', marketer: 'yes', support: 'no', finance: 'no' },
  price: { owner: 'yes', developer: 'no', marketer: 'suggest', support: 'no', finance: 'yes' },
  reply: { owner: 'yes', developer: 'yes', marketer: 'no', support: 'yes', finance: 'no' },
  withdraw: { owner: 'yes', developer: 'no', marketer: 'no', support: 'no', finance: 'with_permission' },
  delete_agent: { owner: 'yes', developer: 'no', marketer: 'no', support: 'no', finance: 'no' },
  team: { owner: 'yes', developer: 'no', marketer: 'no', support: 'no', finance: 'no' },
  view: { owner: 'yes', developer: 'yes', marketer: 'yes', support: 'yes', finance: 'yes' },
};
export const SUPPLIER_ROLES: SupplierRole[] = ['owner', 'developer', 'marketer', 'support', 'finance'];
/** "With permission" needs an explicit grant from the owner stored on the membership. */
export function supplierCan(role: SupplierRole, right: SupplierRight, granted: string[] = []): boolean {
  const l = SUPPLIER_MATRIX[right]?.[role] ?? 'no';
  return l === 'yes' || (l === 'with_permission' && granted.includes(right));
}

export type StaffRole = 'support' | 'moderator' | 'security' | 'finance' | 'editor' | 'admin' | 'auditor';
export type StaffRight =
  | 'overview' | 'review' | 'incidents' | 'kill' | 'users' | 'orgs' | 'suppliers' | 'agents' | 'orders' | 'refund_propose' | 'refund_approve' | 'payouts'
  | 'fraud' | 'disputes' | 'content' | 'storefront' | 'models' | 'settings' | 'audit' | 'messages' | 'staff';
export const STAFF_MATRIX: Record<StaffRole, StaffRight[]> = {
  support: ['overview', 'users', 'orders', 'refund_propose', 'disputes', 'orgs'],
  moderator: ['overview', 'review', 'agents', 'content', 'messages', 'suppliers'],
  security: ['overview', 'review', 'incidents', 'kill', 'agents', 'fraud', 'messages', 'suppliers', 'models', 'audit'],
  finance: ['overview', 'orders', 'refund_propose', 'refund_approve', 'payouts', 'disputes', 'fraud', 'orgs'],
  editor: ['overview', 'storefront'],
  admin: ['overview', 'settings', 'staff', 'orgs', 'suppliers', 'agents', 'models', 'storefront', 'audit', 'kill', 'incidents', 'users'],
  auditor: ['overview', 'audit'],
};
export const STAFF_ROLES = Object.keys(STAFF_MATRIX) as StaffRole[];
export const staffCan = (roles: StaffRole[], right: StaffRight): boolean => roles.some((r) => STAFF_MATRIX[r]?.includes(right));

/** Every one of these needs a second employee (tab 6). */
export const FOUR_EYES = ['approve_high_risk_agent', 'resume_agent', 'stop_platform', 'payout_batch', 'large_refund', 'org_discount', 'staff_role', 'platform_setting', 'emergency_access'] as const;
export type FourEyesAction = (typeof FOUR_EYES)[number];
