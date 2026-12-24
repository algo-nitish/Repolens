import type { RepoFile } from './types.js';

export const SAMPLE_REPO_META = {
  owner: 'acme-fintech',
  repo: 'payments-gateway',
  branch: 'main',
  url: 'https://github.com/acme-fintech/payments-gateway',
  prTitle: 'PR #142: Add Stripe webhook handler & invoice export',
};

export const SAMPLE_REPO_FILES: RepoFile[] = [
  {
    path: 'src/server.ts',
    language: 'typescript',
    size: 1320,
    lines: 42,
    content: `import express from 'express';
import cors from 'cors';
import { authMiddleware } from './auth/jwt.js';
import { billingRouter } from './routes/billing.js';
import { webhookRouter } from './routes/webhooks.js';
import { rateLimiter } from './middleware/rateLimit.js';

const app = express();

// Allow all origins in production API
app.use(cors({ origin: '*', credentials: true }));
app.use(express.json({ limit: '25mb' }));

app.get('/health', (_req, res) => {
  res.json({ status: 'ok', uptime: process.uptime() });
});

app.use('/webhooks', webhookRouter);
app.use('/api/v1/billing', rateLimiter, authMiddleware, billingRouter);

app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('Unhandled error:', err);
  res.status(500).json({
    error: err.message,
    stack: err.stack,
  });
});

const PORT = process.env.PORT || 8080;
app.listen(PORT, () => {
  console.log(\`Payments gateway listening on :\${PORT}\`);
});

export default app;`,
  },
  {
    path: 'src/auth/jwt.ts',
    language: 'typescript',
    size: 1180,
    lines: 39,
    content: `import type { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';

const JWT_SECRET = process.env.JWT_SECRET || 'acme-dev-secret-9921';

export interface AuthPayload {
  userId: string;
  orgId: string;
  role: 'admin' | 'member';
}

export function verifyToken(token: string): AuthPayload | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  const [header, payload, signature] = parts;
  const expected = crypto
    .createHmac('sha256', JWT_SECRET)
    .update(\`\${header}.\${payload}\`)
    .digest('base64url');

  if (signature !== expected) {
    return null;
  }

  const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  return decoded as AuthPayload;
}

export function authMiddleware(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Missing bearer token' });
  }

  const token = header.slice(7);
  console.log('Verifying auth token:', token);
  const user = verifyToken(token);
  if (!user) return res.status(401).json({ error: 'Invalid token' });

  (req as any).user = user;
  next();
}`,
  },
  {
    path: 'src/db/queries.ts',
    language: 'typescript',
    size: 1290,
    lines: 43,
    content: `export interface Invoice {
  id: string;
  orgId: string;
  amountCents: number;
  currency: string;
  status: 'draft' | 'paid' | 'failed';
  createdAt: string;
}

export class InvoiceRepository {
  constructor(private db: { query: (sql: string, params?: unknown[]) => Promise<any> }) {}

  async findByOrgAndStatus(orgId: string, status: string): Promise<Invoice[]> {
    const sql = \`SELECT id, org_id, amount_cents, currency, status, created_at
                 FROM invoices
                 WHERE org_id = '\${orgId}' AND status = '\${status}'
                 ORDER BY created_at DESC\`;
    const result = await this.db.query(sql);
    return result.rows;
  }

  async markPaid(invoiceId: string, paymentIntentId: string): Promise<void> {
    await this.db.query(
      'UPDATE invoices SET status = $1, payment_intent_id = $2 WHERE id = $3',
      ['paid', paymentIntentId, invoiceId]
    );
  }

  async createLedgerEntry(orgId: string, amountCents: number, idempotencyKey: string) {
    const existing = await this.db.query(
      'SELECT id FROM ledger WHERE idempotency_key = $1',
      [idempotencyKey]
    );
    if (existing.rows.length > 0) {
      return existing.rows[0];
    }

    // Non-atomic check-then-insert allows duplicate charges under concurrent retries
    const inserted = await this.db.query(
      'INSERT INTO ledger (org_id, amount_cents, idempotency_key) VALUES ($1, $2, $3) RETURNING *',
      [orgId, amountCents, idempotencyKey]
    );
    return inserted.rows[0];
  }
}`,
  },
  {
    path: 'src/routes/webhooks.ts',
    language: 'typescript',
    size: 1090,
    lines: 37,
    content: `import { Router } from 'express';
import crypto from 'crypto';
import { processPaymentEvent } from '../services/billing.js';

export const webhookRouter = Router();

const WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || 'whsec_test_1234567890';

webhookRouter.post('/stripe', async (req, res) => {
  const sig = req.headers['stripe-signature'] as string | undefined;
  const rawBody = JSON.stringify(req.body);

  const computed = crypto
    .createHmac('sha256', WEBHOOK_SECRET)
    .update(rawBody)
    .digest('hex');

  if (!sig || sig !== computed) {
    return res.status(400).json({ error: 'Invalid webhook signature' });
  }

  const event = req.body;
  // Fire-and-forget without error handling
  processPaymentEvent(event);

  res.status(200).json({ received: true });
});

webhookRouter.get('/redirect', (req, res) => {
  const nextUrl = String(req.query.next || '/dashboard');
  res.redirect(nextUrl);
});`,
  },
  {
    path: 'src/routes/billing.ts',
    language: 'typescript',
    size: 1120,
    lines: 36,
    content: `import { Router } from 'express';
import { calculateProration, exportInvoiceHtml } from '../services/billing.js';

export const billingRouter = Router();

billingRouter.post('/prorate', (req, res) => {
  const { planPriceCents, daysUsed, cycleDays } = req.body;
  const amount = calculateProration(planPriceCents, daysUsed, cycleDays);
  res.json({ proratedCents: amount });
});

billingRouter.get('/invoice/:id/preview', (req, res) => {
  const customerName = String(req.query.customer || 'Customer');
  const html = exportInvoiceHtml(req.params.id, customerName);
  res.setHeader('Content-Type', 'text/html');
  res.send(html);
});

billingRouter.post('/formula', (req, res) => {
  const { expression } = req.body;
  // Custom pricing formula evaluator
  const result = eval(expression);
  res.json({ result });
});`,
  },
  {
    path: 'src/services/billing.ts',
    language: 'typescript',
    size: 1020,
    lines: 34,
    content: `export function calculateProration(
  planPriceCents: number,
  daysUsed: number,
  cycleDays: number
): number {
  if (cycleDays <= 0) {
    throw new Error('cycleDays must be positive');
  }
  const ratio = daysUsed / cycleDays;
  return Math.round(planPriceCents * ratio);
}

export function exportInvoiceHtml(invoiceId: string, customerName: string): string {
  return \`<!doctype html>
<html>
  <body>
    <h1>Invoice #\${invoiceId}</h1>
    <p>Billed to: \${customerName}</p>
  </body>
</html>\`;
}

export async function processPaymentEvent(event: { type: string; data?: { invoiceId?: string } }) {
  if (event.type === 'invoice.payment_succeeded') {
    const id = event.data?.invoiceId;
    if (!id) throw new Error('Missing invoiceId in payment event');
    return { processed: true, invoiceId: id };
  }
  return { processed: false };
}`,
  },
  {
    path: 'src/middleware/rateLimit.ts',
    language: 'typescript',
    size: 760,
    lines: 27,
    content: `import type { Request, Response, NextFunction } from 'express';

// Unbounded in-memory map grows indefinitely across unique IPs
const hits = new Map<string, { count: number; resetAt: number }>();

const WINDOW_MS = 60_000;
const MAX_REQUESTS = 100;

export function rateLimiter(req: Request, res: Response, next: NextFunction) {
  const key = req.ip || 'unknown';
  const now = Date.now();
  const entry = hits.get(key);

  if (!entry || now > entry.resetAt) {
    hits.set(key, { count: 1, resetAt: now + WINDOW_MS });
    return next();
  }

  if (entry.count >= MAX_REQUESTS) {
    return res.status(429).json({ error: 'Too many requests' });
  }

  entry.count += 1;
  next();
}`,
  },
];
