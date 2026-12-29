import { Module, type Provider, type Type } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ApiGuard, ErrorFilter, IdempotencyInterceptor } from './core/api.js';
import { Audit } from './core/audit.js';
import { Bus } from './core/bus.js';
import { Clock } from './core/clock.js';
import { ContentStore } from './core/content.js';
import { Db } from './core/db.js';
import { Jobs } from './core/jobs.js';
import { Notify } from './core/notify.js';
import { SessionReader } from './core/session.js';
import { Telemetry } from './core/telemetry.js';
import { Vault } from './core/vault.js';
import { AccountController, Accounts } from './modules/account.js';
import { FourEyes, StaffController, StaffJobs } from './modules/admin-core.js';
import { StaffMoneyController } from './modules/admin-money.js';
import { StaffPeopleController } from './modules/admin-people.js';
import { Safety, StaffSafetyController } from './modules/admin-safety.js';
import { PublicSiteController, Settings, StaffSiteController } from './modules/admin-site.js';
import { Appeals, AppealsController, StaffAppealsController } from './modules/appeals.js';
import { AuthController, AuthService } from './modules/auth.js';
import { Billing, BillingController } from './modules/billing.js';
import { Cases, CasesController } from './modules/cases.js';
import { Catalog, CatalogController } from './modules/catalog.js';
import { Chat, ChatController } from './modules/chat.js';
import { Connectors } from './modules/connectors.js';
import { ImportController } from './modules/import.js';
import { AgentServers } from './modules/servers.js';
import { Fraud } from './modules/fraud.js';
import { Gateway } from './modules/gateway.js';
import { HealthController } from './modules/health.js';
import { Integrity, IntegrityController } from './modules/integrity.js';
import { Hooks } from './modules/hooks.js';
import { ConnectionsController, Installs, InstallsController } from './modules/installs.js';
import { Ledger } from './modules/ledger.js';
import { HelperController } from './modules/helper.js';
import { Mcp, McpController } from './modules/mcp.js';
import { McpStudio } from './modules/mcp-studio.js';
import { Programs, ProgramsController } from './modules/programs.js';
import { Media, MediaController } from './modules/media.js';
import { ModelGateway } from './modules/models.js';
import { Orders, OrdersController } from './modules/orders.js';
import { ScimController, Sso, SsoController } from './modules/org-access.js';
import { Orgs, OrgsController } from './modules/orgs.js';
import { Plans } from './modules/plans.js';
import { Payouts, WalletController } from './modules/payouts.js';
import { CryptoPartner, Providers, SandboxProvider, StripeProvider } from './modules/providers.js';
import { Review } from './modules/review.js';
import { DeviceController, Devices } from './modules/device.js';
import { Runs, RunsController } from './modules/runs.js';
import { BubblewrapDriver, FirecrackerDriver, Sandbox } from './modules/sandbox.js';
import { FileScanner } from './modules/scan.js';
import { SupplierController, Suppliers } from './modules/supplier.js';
import { Vat } from './modules/tax.js';
import { Workflows, WorkflowsController } from './modules/workflows.js';

const providers: Provider[] = [
  Clock, Db, Telemetry, Bus, Vault, ContentStore, Jobs, Notify, Audit, SessionReader,
  { provide: APP_GUARD, useClass: ApiGuard }, { provide: APP_INTERCEPTOR, useClass: IdempotencyInterceptor }, { provide: APP_FILTER, useClass: ErrorFilter },
  AgentServers, AuthService, Accounts, Billing, Cases, Catalog, Chat, Connectors, Fraud, Gateway, Hooks, Installs, Ledger, Mcp, McpStudio, Programs, Media, ModelGateway, Orders, Orgs, Sso, Payouts, Plans, CryptoPartner, Providers, SandboxProvider, StripeProvider,
  Review, Runs, Devices, BubblewrapDriver, FirecrackerDriver, Sandbox, FileScanner, Suppliers, Vat, Workflows, FourEyes, StaffJobs, Safety, Settings, Appeals, Integrity,
];
export const publicControllers: Type[] = [HealthController, AuthController, IntegrityController, AccountController, CatalogController, OrdersController, BillingController, WalletController, InstallsController, ConnectionsController, HelperController, McpController, ProgramsController, RunsController, DeviceController, MediaController, ImportController, SupplierController, ChatController, CasesController, AppealsController, OrgsController, SsoController, ScimController, WorkflowsController, PublicSiteController];
export const staffControllers: Type[] = [StaffController, StaffSafetyController, StaffPeopleController, StaffMoneyController, StaffSiteController, StaffAppealsController];

/** The site, the apps and the public API. Staff routes do not exist in this process. */
@Module({ providers, controllers: publicControllers })
export class AppModule {}
/** The console of employees. It runs apart, on a closed address. */
@Module({ providers, controllers: [HealthController, AuthController, ...staffControllers] })
export class AdminModule {}
/** Background work without HTTP. */
@Module({ providers })
export class WorkerModule {}
/** Everything in one process, for tests. */
@Module({ providers, controllers: [...publicControllers, ...staffControllers] })
export class TestModule {}
