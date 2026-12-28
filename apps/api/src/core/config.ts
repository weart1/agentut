import { z } from 'zod';

const bool = z.enum(['true', 'false', '1', '0']).transform((v) => v === 'true' || v === '1');
const schema = z.object({
  NODE_ENV: z.string().default('development'),
  PORT: z.coerce.number().default(4000),
  ADMIN_PORT: z.coerce.number().default(4001),
  WEB_URL: z.string().url().default('http://localhost:3000'),
  /** The workspace at an address of its own, a subdomain of the site. Empty: it stays on the site, under /work. */
  WORK_URL: z.union([z.literal(''), z.url()]).default(''),
  ANDROID_PASSKEY_ORIGIN: z.string().default(''), // android:apk-key-hash:… of the signing key of the app
  ADMIN_URL: z.string().url().default('http://localhost:3003'),
  STATUS_URL: z.string().url().default('http://localhost:3002'),
  API_URL: z.string().url().default('http://localhost:4000'),
  CONTENT_URL: z.string().url().default('http://localhost:4000'),
  DATABASE_URL: z.string().default('postgres://agentut_app:app_dev@localhost:5432/agentut'),
  DATABASE_SERVICE_URL: z.string().default('postgres://agentut_service:service_dev@localhost:5432/agentut'),
  DATABASE_VAULT_URL: z.string().default('postgres://agentut_vault:vault_dev@localhost:5432/agentut'),
  DATABASE_ADMIN_URL: z.string().default('postgres://postgres:postgres@localhost:5432/postgres'),
  /** Administrators of the content databases, when these live on other servers. Only scripts/db.ts needs them. */
  CONTENT_US_ADMIN_URL: z.string().optional(), CONTENT_EU_ADMIN_URL: z.string().optional(),
  CONTENT_DB_US: z.string().default('postgres://agentut_service:service_dev@localhost:5432/agentut_content_us'),
  CONTENT_DB_EU: z.string().default('postgres://agentut_service:service_dev@localhost:5432/agentut_content_eu'),
  /** 32 bytes, base64. In production the wrapping key stays in KMS and this value is not set. */
  KMS_LOCAL_KEY: z.string().default('ZGV2LW9ubHkta2V5LWRldi1vbmx5LWtleS0zMmJ5dGU='),
  KMS_KEY_ARN: z.string().optional(),
  /** Another address of the key service. Only tests use it. */
  KMS_ENDPOINT: z.url().optional(),
  /** A bucket with object lock in the security account. The journal is copied there every minute. */
  AUDIT_BUCKET: z.string().optional(), AUDIT_REGION: z.string().default('us-east-1'),
  /** One server without a second account: the journal stays only in the database. It has to be said aloud. */
  AUDIT_LOCAL: bool.default(false),
  /** Packages with code of suppliers. Off where the sandbox shares a server with other programs. */
  SUPPLIER_CODE: bool.default(true),
  JWT_SECRET: z.string().min(32).default('dev-only-jwt-secret-dev-only-jwt-secret'),
  /** Two keys that sign versions of agents: the address of a KMS key or a private key as PEM in base64. The previous ones are public keys, separated by commas. */
  SIGNING_BUILD_KEY: z.string().optional(), SIGNING_BUILD_PREVIOUS: z.string().default(''),
  SIGNING_RELEASE_KEY: z.string().optional(), SIGNING_RELEASE_PREVIOUS: z.string().default(''),
  /** 'off': free agents work, everything that costs money waits until Stripe is connected. */
  PAYMENT_MODE: z.enum(['stripe', 'sandbox', 'off']).default('sandbox'),
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().default('whsec_dev_only'),
  /** Events of the accounts of suppliers come through a second address in Stripe, which has a secret of its own. */
  STRIPE_CONNECT_WEBHOOK_SECRET: z.string().optional(),
  STRIPE_TAX: bool.default(false),
  /** 'vies' asks the official EU and UK registers; 'offline' checks the format only and is refused in production. */
  VAT_PROVIDER: z.enum(['vies', 'offline']).default('offline'),
  CRYPTO_ENABLED: bool.default(false),
  CRYPTO_PARTNER_URL: z.string().optional(),
  CRYPTO_WEBHOOK_SECRET: z.string().default('crypto_dev_only'),
  APPLE_BUNDLE_ID: z.string().default('com.agentut.app'),
  APPLE_ROOT_CERT_SHA256: z.string().default('63343abfb89a6a03ebb57e9b3f5fa7be7c4f5c756f3017b3a8c488c3653e9179'),
  /** Team and bundle, TEAMID.com.agentut.app. With it the server asks Apple whether the app is genuine. */
  APPLE_APP_ID: z.string().optional(),
  /** The JSON key of a service account of Google, as it is or in base64: purchases in the store and Play Integrity. */
  GOOGLE_PLAY_KEY: z.string().optional(),
  /** The number of the project in Google Cloud. With it the server asks Google whether the app is genuine. */
  GOOGLE_CLOUD_PROJECT: z.string().regex(/^\d+$/).optional(),
  ANTHROPIC_API_KEY: z.string().optional(),
  ANTHROPIC_BASE_URL: z.string().default('https://api.anthropic.com'),
  OPENAI_COMPATIBLE_URL: z.string().optional(),
  OPENAI_COMPATIBLE_KEY: z.string().optional(),
  SANDBOX_DRIVER: z.enum(['bubblewrap', 'firecracker']).default('bubblewrap'),
  FIRECRACKER_KERNEL: z.string().optional(),
  FIRECRACKER_ROOTFS: z.string().optional(),
  GOOGLE_CLIENT_ID: z.string().optional(), GOOGLE_CLIENT_SECRET: z.string().optional(),
  APPLE_CLIENT_ID: z.string().optional(), APPLE_CLIENT_SECRET: z.string().optional(),
  MICROSOFT_CLIENT_ID: z.string().optional(), MICROSOFT_CLIENT_SECRET: z.string().optional(),
  SLACK_CLIENT_ID: z.string().optional(), SLACK_CLIENT_SECRET: z.string().optional(),
  HUBSPOT_CLIENT_ID: z.string().optional(), HUBSPOT_CLIENT_SECRET: z.string().optional(),
  GITHUB_CLIENT_ID: z.string().optional(), GITHUB_CLIENT_SECRET: z.string().optional(),
  MAIL_API_URL: z.string().optional(), MAIL_API_KEY: z.string().optional(), MAIL_FROM: z.string().default('Agentut <no-reply@agentut.example>'),
  PUSH_RELAY_URL: z.string().optional(),
  CLAMAV_HOST: z.string().optional(),
  RUN_WORKERS: z.coerce.number().default(4),
  /** Whose tasks this worker takes: everybody's (*), of companies without own machines (common) or of one company (org:<id>). */
  WORKER_POOL: z.string().regex(/^(\*|common|org:[0-9a-f-]{36})$/).default('*'),
  /** How long a stopping process waits for the work it has already taken. What is not finished goes to another worker. */
  DRAIN_SECONDS: z.coerce.number().default(5),
  /**
   * How many proxies stand in front of the API, or 'private': every proxy with an address of a private network is ours.
   * The address of a person is the first one that is not ours, counted from the server.
   */
  TRUST_PROXY: z.union([z.literal('private'), z.coerce.number().int().min(0)]).default(1),
  /** The header where our own entry writes the country of a person. Any other header could come from the person. */
  COUNTRY_HEADER: z.string().default('x-client-country'),
  INLINE_WORKER: bool.default(true),
  /** Shows sign-in codes on the page. Refused in production. */
  DEV_LOGIN: bool.default(false),
  /** Browser tests share one sign-in between many windows, so on a test stand an access token may live longer. */
  DEV_ACCESS_MINUTES: z.coerce.number().int().min(1).max(240).optional(),
});
export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const clean = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== ''));
  const c = schema.parse(clean);
  // The task that prepares databases serves nobody, so it gets no keys of services and nothing is asked of it.
  if (c.NODE_ENV === 'production' && !/[\\/]scripts[\\/]db\.[jt]s$/.test(process.argv[1] ?? '')) {
    const bad: string[] = [];
    if (c.DEV_LOGIN) bad.push('DEV_LOGIN'); if (c.DEV_ACCESS_MINUTES) bad.push('DEV_ACCESS_MINUTES');
    if (c.JWT_SECRET.startsWith('dev-only')) bad.push('JWT_SECRET');
    if (!c.KMS_KEY_ARN && !env.KMS_LOCAL_KEY) bad.push('KMS_KEY_ARN');
    if (!c.AUDIT_BUCKET && !c.AUDIT_LOCAL) bad.push('AUDIT_BUCKET');
    if (c.PAYMENT_MODE === 'sandbox') bad.push('PAYMENT_MODE');
    if (c.VAT_PROVIDER === 'offline') bad.push('VAT_PROVIDER');
    if (c.PAYMENT_MODE === 'stripe' && c.STRIPE_WEBHOOK_SECRET === 'whsec_dev_only') bad.push('STRIPE_WEBHOOK_SECRET'); if (c.PAYMENT_MODE === 'stripe' && !c.STRIPE_CONNECT_WEBHOOK_SECRET) bad.push('STRIPE_CONNECT_WEBHOOK_SECRET');
    if (c.CRYPTO_ENABLED && c.CRYPTO_PARTNER_URL && c.CRYPTO_WEBHOOK_SECRET === 'crypto_dev_only') bad.push('CRYPTO_WEBHOOK_SECRET');
    if (!c.MAIL_API_URL || !c.MAIL_API_KEY) bad.push('MAIL_API_URL and MAIL_API_KEY'); // without them nobody gets a sign-in code
    if (!c.SIGNING_BUILD_KEY || !c.SIGNING_RELEASE_KEY) bad.push('SIGNING_*_KEY');
    if (bad.length) throw new Error(`Refusing to start in production with development values: ${bad.join(', ')}`);
  }
  return c;
}
export const config = loadConfig();
export const isProd = config.NODE_ENV === 'production';
