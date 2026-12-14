import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { BillingStatus, CsvLedgerRow, PlanInterval } from './proxy-pool-types';

export const CSV_LEDGER_HEADERS = [
  'user_id',
  'email',
  'display_name',
  'key_prefix',
  'plan_interval',
  'billing_status',
  'amount_paid',
  'currency',
  'payment_provider',
  'payment_ref',
  'recovery_token_salt',
  'recovery_token_hash',
  'passcode_vault',
  'created_at',
  'plan_expires_at',
  'grace_until',
  'last_reinstatement_at',
  'key_hash',
  'status',
] as const;

export interface CsvLedgerRecord {
  user_id: string;
  email: string;
  display_name: string;
  key_prefix: string;
  plan_interval: PlanInterval;
  billing_status: BillingStatus;
  amount_paid: string;
  currency: string;
  payment_provider: string;
  payment_ref: string;
  recovery_token_salt: string;
  recovery_token_hash: string;
  passcode_vault: string;
  created_at: string;
  plan_expires_at: string;
  grace_until: string;
  last_reinstatement_at: string;
  key_hash: string;
  status: string;
}

const VAULT_SALT = 'ipcraze-passcode-vault-v1';

let cachedVaultSecretInput = '';
let cachedVaultKey: Buffer | null = null;

function getVaultKey(): Buffer {
  const rawSecret =
    process.env.PASSCODE_VAULT_SECRET?.trim() ||
    process.env.PROXY_POOL_API_KEY?.trim() ||
    'rp_dev_local_secret_key_change_me';

  if (cachedVaultKey && cachedVaultSecretInput === rawSecret) {
    return cachedVaultKey;
  }
  cachedVaultSecretInput = rawSecret;
  cachedVaultKey = crypto.scryptSync(rawSecret, VAULT_SALT, 32, { N: 16384, r: 8, p: 1 });
  return cachedVaultKey;
}

export function encryptPasscodeVault(passcode: string): string {
  const key = getVaultKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(passcode, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64url')}:${tag.toString('base64url')}:${encrypted.toString('base64url')}`;
}

export function decryptPasscodeVault(vaultPayload: string): string | null {
  if (!vaultPayload || !vaultPayload.startsWith('v1:')) return null;
  const parts = vaultPayload.split(':');
  if (parts.length !== 4) return null;
  try {
    const key = getVaultKey();
    const iv = Buffer.from(parts[1], 'base64url');
    const tag = Buffer.from(parts[2], 'base64url');
    const ciphertext = Buffer.from(parts[3], 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    return null;
  }
}

export function sanitizeCsvCell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value);
  // Neutralize spreadsheet formula injection (=, +, -, @, tab, CR)
  if (/^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  // RFC 4180 quoting if commas, quotes, or newlines are present
  if (/[",\r\n]/.test(text)) {
    text = `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function renderCsvLedger(records: CsvLedgerRecord[]): string {
  const lines: string[] = [CSV_LEDGER_HEADERS.join(',')];
  for (const rec of records) {
    const row = CSV_LEDGER_HEADERS.map((col) => sanitizeCsvCell(rec[col]));
    lines.push(row.join(','));
  }
  return `${lines.join('\n')}\n`;
}

function unescapeNeutralizedCell(value: string): string {
  if (value.length >= 2 && value[0] === "'" && /^[=+\-@\t\r]/.test(value[1])) {
    return value.slice(1);
  }
  return value;
}

export function parseCsvLedger(csvText: string, maxRows = 5000): CsvLedgerRecord[] {
  const cleanText = csvText.replace(/^\uFEFF/, '');
  const rawRows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < cleanText.length; i += 1) {
    const ch = cleanText[i];
    if (inQuotes) {
      if (ch === '"') {
        if (cleanText[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r') {
      continue;
    } else if (ch === '\n') {
      row.push(cell);
      if (row.some((c) => c.trim().length > 0)) {
        rawRows.push(row);
        if (rawRows.length > maxRows + 1) break;
      }
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    if (row.some((c) => c.trim().length > 0)) {
      rawRows.push(row);
    }
  }

  if (rawRows.length < 2) return [];
  const headerIndex = new Map<string, number>();
  rawRows[0].forEach((h, idx) => {
    headerIndex.set(h.trim().toLowerCase(), idx);
  });
  if (!headerIndex.has('user_id')) return [];

  const getField = (cols: string[], name: string): string => {
    const idx = headerIndex.get(name);
    if (idx === undefined || idx >= cols.length) return '';
    return unescapeNeutralizedCell(cols[idx].trim());
  };

  const out: CsvLedgerRecord[] = [];
  for (let r = 1; r < rawRows.length && out.length < maxRows; r += 1) {
    const cols = rawRows[r];
    const userId = getField(cols, 'user_id').toLowerCase();
    if (!userId) continue;

    const rawInterval = getField(cols, 'plan_interval').toLowerCase();
    const planInterval: PlanInterval =
      rawInterval === 'monthly' || rawInterval === 'yearly' ? rawInterval : 'free';

    const rawBilling = getField(cols, 'billing_status').toLowerCase();
    const billingStatus: BillingStatus =
      rawBilling === 'active' || rawBilling === 'grace_period' || rawBilling === 'paused'
        ? rawBilling
        : 'free';

    out.push({
      user_id: userId,
      email: getField(cols, 'email'),
      display_name: getField(cols, 'display_name') || userId,
      key_prefix: getField(cols, 'key_prefix') || 'ipc_restored',
      plan_interval: planInterval,
      billing_status: billingStatus,
      amount_paid: getField(cols, 'amount_paid') || '0.00',
      currency: getField(cols, 'currency').toUpperCase().slice(0, 3) || 'USD',
      payment_provider: getField(cols, 'payment_provider') || 'free',
      payment_ref: getField(cols, 'payment_ref'),
      recovery_token_salt: getField(cols, 'recovery_token_salt'),
      recovery_token_hash: getField(cols, 'recovery_token_hash'),
      passcode_vault: getField(cols, 'passcode_vault'),
      created_at: getField(cols, 'created_at') || new Date().toISOString(),
      plan_expires_at: getField(cols, 'plan_expires_at'),
      grace_until: getField(cols, 'grace_until'),
      last_reinstatement_at: getField(cols, 'last_reinstatement_at'),
      key_hash: getField(cols, 'key_hash'),
      status: getField(cols, 'status').toLowerCase(),
    });
  }

  return out;
}

export function resolveCsvLedgerPath(): string {
  const configured = process.env.USERS_CSV_PATH?.trim();
  if (!configured) {
    return path.resolve(process.cwd(), '.data', 'ipcraze-users.csv');
  }
  return path.resolve(process.cwd(), configured);
}

export function writeCsvLedgerFile(records: CsvLedgerRecord[]): {
  filePath: string;
  csvText: string;
  written: boolean;
} {
  const csvText = renderCsvLedger(records);
  const filePath = resolveCsvLedgerPath();
  try {
    const dir = path.dirname(filePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${filePath}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, csvText, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, filePath);
    try {
      fs.chmodSync(filePath, 0o600);
    } catch {
      // Ignore chmod errors on unsupported platforms
    }
    return { filePath, csvText, written: true };
  } catch {
    return { filePath, csvText, written: false };
  }
}

export function toPublicCsvRow(rec: CsvLedgerRecord): CsvLedgerRow {
  return {
    user_id: rec.user_id,
    email: rec.email,
    display_name: rec.display_name,
    key_prefix: rec.key_prefix,
    plan_interval: rec.plan_interval,
    billing_status: rec.billing_status,
    amount_paid: rec.amount_paid,
    currency: rec.currency,
    payment_provider: rec.payment_provider,
    payment_ref: rec.payment_ref,
    created_at: rec.created_at,
    plan_expires_at: rec.plan_expires_at,
    grace_until: rec.grace_until,
    last_reinstatement_at: rec.last_reinstatement_at,
    has_passcode_vault: Boolean(rec.passcode_vault),
  };
}
