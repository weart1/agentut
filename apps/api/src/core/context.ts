import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { OrgLevel, OrgRight, OrgRole, Region, StaffRole, SupplierRole } from '@agentut/shared';

export interface OrgMembership { id: string; role: OrgRole; department_id: string | null; overrides: Partial<Record<OrgRight, OrgLevel>> | null; plan: string; name: string; region: Region; require_mfa?: boolean }
export interface SupplierMembership { id: string; role: SupplierRole; granted: string[]; name: string; slug: string; plan: string; status: string }
export interface Ctx {
  userId: string; email: string; name: string; country: string; region: Region; timezone: string; mfa: boolean;
  sessionId: string | null; audience: 'app' | 'staff'; platform: string; reauthAt: number | null; deviceId: string | null;
  orgs: OrgMembership[]; suppliers: SupplierMembership[];
  org?: OrgMembership & { level: OrgLevel }; supplier?: SupplierMembership;
  staff?: { roles: StaffRole[] }; apiKey?: { id: string; scopes: string[] };
  ip: string; requestId: string;
}
export const In = createParamDecorator((_: unknown, c: ExecutionContext) => c.switchToHttp().getRequest().input);
export const C = createParamDecorator((_: unknown, c: ExecutionContext) => c.switchToHttp().getRequest().ctx);
export const Req = createParamDecorator((_: unknown, c: ExecutionContext) => c.switchToHttp().getRequest());
export const Res = createParamDecorator((_: unknown, c: ExecutionContext) => c.switchToHttp().getResponse());
