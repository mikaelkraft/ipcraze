import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import tls from 'node:tls';
import zlib from 'node:zlib';
import type {
  AdsProvider,
  AlertTestResponse,
  AnonymityLevel,
  ApiKeyCreateResponse,
  ApiKeyListResponse,
  ApiKeyRecord,
  AuditEvent,
  AuditEventKind,
  BillingStatus,
  CsvLedgerRow,
  EchoMode,
  EvictResponse,
  ImportProxiesResponse,
  LeaseResponse,
  PaymentProvider,
  PendingEmailItem,
  PlanInterval,
  PoolConfigUpdate,
  PoolConfigView,
  PoolSnapshot,
  PoolVisibility,
  ProbeResponse,
  ProxyProtocol,
  ProxyRecord,
  ReinstatementRequestResponse,
  RelayResponse,
  TenantCreateResponse,
  TenantMode,
  TenantPruneResponse,
  TenantRecord,
  UserIdRecoveryResponse,
} from './proxy-pool-types';
import {
  decryptPasscodeVault,
  encryptPasscodeVault,
  parseCsvLedger,
  renderCsvLedger,
  toPublicCsvRow,
  writeCsvLedgerFile,
  type CsvLedgerRecord,
} from './csv-ledger';
import { getPaymentProviderStatus, type VerifiedPaymentResult } from './payment-providers';
import {
  getNeonPersistenceStatus,
  isNeonConfigured,
  loadStateFromNeon,
  recordLiveEventToNeon,
  saveStateToNeon,
  type NeonPersistenceStatus,
} from './neon-db';
import { ensureKeepAwakeStarted } from './keep-awake';
import {
  sendTransactionalEmail,
  type EmailDeliveryResult,
} from './email-delivery';

export const DEFAULT_PROXY_SOURCES: string[] = [
  'https://api.proxyscrape.com/v2/?request=displayproxies&protocol=http&timeout=5000&country=all&ssl=all&anonymity=all',
  'https://api.proxyscrape.com/v2/?request=displayproxies&protocol=socks5&timeout=5000&country=all',
  'https://api.proxyscrape.com/v2/?request=displayproxies&protocol=socks4&timeout=5000&country=all',
  'https://raw.githubusercontent.com/TheSpeedX/PROXY-List/master/http.txt',
  'https://raw.githubusercontent.com/TheSpeedX/PROXY-List/master/socks5.txt',
  'https://raw.githubusercontent.com/TheSpeedX/PROXY-List/master/socks4.txt',
  'https://raw.githubusercontent.com/monosans/proxy-list/main/proxies/http.txt',
  'https://raw.githubusercontent.com/monosans/proxy-list/main/proxies/socks5.txt',
  'https://raw.githubusercontent.com/monosans/proxy-list/main/proxies/socks4.txt',
  'https://raw.githubusercontent.com/proxifly/free-proxy-list/main/proxies/protocols/http/data.txt',
  'https://raw.githubusercontent.com/proxifly/free-proxy-list/main/proxies/protocols/socks5/data.txt',
  'https://raw.githubusercontent.com/proxifly/free-proxy-list/main/proxies/protocols/socks4/data.txt',
  'https://raw.githubusercontent.com/mmpx12/proxy-list/master/https.txt',
  'https://raw.githubusercontent.com/mmpx12/proxy-list/master/socks5.txt',
  'https://raw.githubusercontent.com/clarketm/proxy-list/master/proxy-list-raw.txt',
  'https://free-proxy-list.net/',
  'https://www.sslproxies.org/',
  'https://www.socks-proxy.net/',
];

export const EVICT_QUORUM_REQUIRED = 3;
export const EVICT_REPORT_WINDOW_MS = 30 * 60 * 1000; // 30 minutes
export const CALLER_AVOID_TTL_MS = 15 * 60 * 1000; // 15 minutes
export const EVICT_REPORTS_PER_MIN_LIMIT = 15;
export const PROBE_PER_MIN_LIMIT = 12;
export const RELAY_FAILURE_THRESHOLD = 2;
const MAX_SCRAPE_SOURCE_BYTES = 262144; // 256 KB cap per proxy source list
const BACKGROUND_REPLENISH_MIN_GAP_MS = 120_000; // 2 min cooldown between auto-replenishes
const NEON_SYNC_DEBOUNCE_MS = 15_000; // Debounce non-critical Neon JSONB writes to 15s

const MAX_QUARANTINE_ENTRIES = 2000;
const MAX_AUDIT_EVENTS = 250;
const MAX_CANDIDATES_PER_SCRAPE = 400;
const MAX_IMPORT_ENTRIES = 500;
const MAX_RELAY_BODY_BYTES = 65536;
const USER_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{1,47}$/;
const HTTP_HEADER_TOKEN_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const CONTROL_CHAR_PATTERN = /[\x00-\x1f\x7f]/;

interface CandidateProxy {
  id: string;
  protocol: ProxyProtocol;
  host: string;
  port: number;
  source: string;
  username?: string;
  password?: string;
  country?: string | null;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const VALID_PROVIDERS: PaymentProvider[] = ['stripe', 'paypal', 'flutterwave'];
const VALID_ADS_PROVIDERS: AdsProvider[] = ['none', 'adsense', 'custom'];

export const VISITOR_REPLENISH_COOLDOWN_SEC = 2 * 60 * 60; // 2 hours
export const ADMIN_REPLENISH_COOLDOWN_SEC = 5 * 60; // 5 minutes
const MAX_REPLENISH_COOLDOWN_ENTRIES = 4096;

function formatCooldownDuration(totalSeconds: number): string {
  const secs = Math.max(1, Math.ceil(totalSeconds));
  const hours = Math.floor(secs / 3600);
  const mins = Math.floor((secs % 3600) / 60);
  const remSecs = secs % 60;
  if (hours > 0) {
    return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  }
  if (mins > 0) {
    return remSecs > 0 ? `${mins}m ${remSecs}s` : `${mins}m`;
  }
  return `${remSecs}s`;
}

function sanitizeAdsenseClient(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const cleaned = raw.trim();
  return /^ca-pub-\d{8,24}$/i.test(cleaned) ? cleaned : '';
}

function sanitizeAdSlot(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const cleaned = raw.trim();
  return /^[a-zA-Z0-9_-]{1,32}$/.test(cleaned) ? cleaned : '';
}

function sanitizeSafeHttpsUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const cleaned = raw.trim();
  if (!cleaned) return '';
  try {
    const u = new URL(cleaned);
    if (u.protocol === 'https:') return u.toString();
  } catch {
    // Reject invalid or non-https URLs
  }
  return '';
}
const MAX_PENDING_CHECKOUTS = 500;
const MAX_PENDING_EMAILS = 200;
export const MAX_USER_API_KEYS = 5;

interface InternalApiKey {
  id: string;
  label: string;
  key_prefix: string;
  key_hash: string;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
  status: 'active' | 'revoked';
}

interface InternalTenant {
  id: string;
  user_id: string;
  name: string;
  email: string | null;
  key_prefix: string;
  status: 'active' | 'evicted' | 'paused';
  plan_interval: PlanInterval;
  amount_paid: number;
  currency: string;
  payment_provider: PaymentProvider | 'free' | 'admin';
  payment_ref: string | null;
  plan_expires_at: string | null;
  grace_until: string | null;
  created_at: string;
  last_used_at: string | null;
  evicted_at: string | null;
  evict_reason: string | null;
  last_reinstatement_at: string | null;
  lease_count: number;
  relay_count: number;
  success_count: number;
  key_hash: string;
  api_keys?: InternalApiKey[];
  passcode_salt: string | null;
  passcode_hash: string | null;
  passcode_vault: string | null;
  recovery_token_salt: string | null;
  recovery_token_hash: string | null;
}

export interface PendingCheckoutIntent {
  reference: string;
  provider: PaymentProvider;
  sessionId?: string;
  userId: string;
  email: string;
  displayName: string;
  passcodeVault: string;
  passcodeSalt: string;
  passcodeHash: string;
  interval: 'monthly' | 'yearly';
  amount: number;
  currency: string;
  createdAtMs: number;
  expiresAtMs: number;
}

interface ReinstatementGrant {
  tokenId: string;
  signedToken: string;
  userId: string;
  resetCodeHash: string;
  expiresAtMs: number;
  used: boolean;
}

interface StickyBinding {
  proxyId: string;
  expiresAt: number;
}

interface PersistedState {
  config?: Record<string, unknown>;
  manualSources?: Record<string, string[]>;
  metrics?: {
    totalLeases?: number;
    totalEvictions?: number;
    totalRelays?: number;
    successfulRelays?: number;
  };
  tenants?: InternalTenant[];
  adminApiKeys?: InternalApiKey[];
  pendingEmails?: PendingEmailItem[];
  processedPaymentRefs?: string[];
  proxies?: Array<{
    record: ProxyRecord;
    auth?: [string, string];
  }>;
  quarantine?: Array<[string, number]>;
}

export interface AuthPrincipal {
  role: 'admin' | 'tenant';
  tenantId: string | null;
  name: string;
  keyId?: string;
  isMasterAdmin?: boolean;
}

function getAdminKey(): string {
  return process.env.PROXY_POOL_API_KEY || 'rp_dev_local_secret_key_change_me';
}

function getAdminLogin(): string {
  const raw = (process.env.ADMIN_LOGIN || '').trim();
  if (!raw || raw.length < 6) return '';
  const colonIdx = raw.indexOf(':');
  if (colonIdx <= 0 || colonIdx >= raw.length - 1) return '';
  return raw;
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function hashPasscodeScrypt(passcode: string, salt: string): string {
  const dk = crypto.scryptSync(passcode, salt, 32, { N: 16384, r: 8, p: 1 });
  return `scrypt$${dk.toString('hex')}`;
}

function verifyPasscode(
  passcode: string,
  salt: string,
  storedHash: string
): { matched: boolean; needsUpgrade: boolean } {
  if (storedHash.startsWith('scrypt$')) {
    const expected = hashPasscodeScrypt(passcode, salt);
    return { matched: timingSafeEqualStr(expected, storedHash), needsUpgrade: false };
  }
  const legacy = sha256Hex(`${salt}:${passcode}`);
  return { matched: timingSafeEqualStr(legacy, storedHash), needsUpgrade: true };
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function maskSecret(val: string): string {
  const clean = val.trim();
  if (!clean) return '';
  if (clean.length <= 8) return '****';
  return `...${clean.slice(-6)}`;
}

function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!local || !domain) return '***';
  const visible = local.length <= 2 ? local[0] || '*' : local.slice(0, 2);
  return `${visible}***@${domain}`;
}

function parseEnvPaymentProviders(): PaymentProvider[] {
  const raw = process.env.PAYMENT_PROVIDERS;
  if (!raw || !raw.trim()) {
    return ['stripe', 'paypal', 'flutterwave'];
  }
  const parsed = raw
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter((s): s is PaymentProvider => VALID_PROVIDERS.includes(s as PaymentProvider));
  return parsed.length > 0 ? Array.from(new Set(parsed)) : ['stripe', 'paypal', 'flutterwave'];
}

function getReinstatementSigningKey(): string {
  return (
    process.env.PASSCODE_VAULT_SECRET?.trim() ||
    process.env.PROXY_POOL_API_KEY?.trim() ||
    'rp_dev_local_secret_key_change_me'
  );
}

function isPublicIPv4(host: string): boolean {
  const parts = host.split('.');
  if (parts.length !== 4) return false;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b] = nums;
  if (a === 0 || a === 10 || a === 127) return false;
  if (a === 169 && b === 254) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 168) return false;
  if (a >= 224) return false;
  return true;
}

function parseIPv6Hextets(ip: string): number[] | null {
  let normalized = ip.toLowerCase();
  const lastColon = normalized.lastIndexOf(':');
  if (lastColon >= 0 && normalized.slice(lastColon + 1).includes('.')) {
    const ipv4Part = normalized.slice(lastColon + 1);
    if (!net.isIPv4(ipv4Part)) return null;
    const octets = ipv4Part.split('.').map(Number);
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    normalized = `${normalized.slice(0, lastColon)}:${hi}:${lo}`;
  }
  const doubleColonParts = normalized.split('::');
  if (doubleColonParts.length > 2) return null;
  const left = doubleColonParts[0] ? doubleColonParts[0].split(':') : [];
  const right =
    doubleColonParts.length === 2 && doubleColonParts[1] ? doubleColonParts[1].split(':') : [];
  const missing = 8 - (left.length + right.length);
  if (doubleColonParts.length === 1 && missing !== 0) return null;
  if (doubleColonParts.length === 2 && missing < 1) return null;
  const full = [...left, ...Array(Math.max(0, missing)).fill('0'), ...right];
  if (full.length !== 8) return null;
  const out: number[] = [];
  for (const part of full) {
    if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
    out.push(parseInt(part, 16));
  }
  return out;
}

export function isBlockedIpAddress(rawIp: string): boolean {
  const cleaned = rawIp.trim().split('%')[0].toLowerCase();
  if (net.isIPv4(cleaned)) {
    return !isPublicIPv4(cleaned);
  }
  if (net.isIPv6(cleaned)) {
    const h = parseIPv6Hextets(cleaned);
    if (!h) return true;
    const isAllZeroPrefix96 = h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0;
    // Unspecified (::), loopback (::1), and deprecated IPv4-compatible (::/96)
    if (isAllZeroPrefix96 && h[5] === 0) return true;
    // IPv4-mapped IPv6 (::ffff:0:0/96) — handles both dotted and hex-encoded forms
    if (isAllZeroPrefix96 && h[5] === 0xffff) {
      const embeddedV4 = `${h[6] >> 8}.${h[6] & 0xff}.${h[7] >> 8}.${h[7] & 0xff}`;
      return !isPublicIPv4(embeddedV4);
    }
    // NAT64 well-known prefix (64:ff9b::/96)
    if (h[0] === 0x0064 && h[1] === 0xff9b && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0) {
      const embeddedV4 = `${h[6] >> 8}.${h[6] & 0xff}.${h[7] >> 8}.${h[7] & 0xff}`;
      return !isPublicIPv4(embeddedV4);
    }
    // Discard-only prefix (100::/64)
    if (h[0] === 0x0100 && h[1] === 0 && h[2] === 0 && h[3] === 0) return true;
    // Documentation prefix (2001:db8::/32)
    if (h[0] === 0x2001 && h[1] === 0x0db8) return true;
    // Unique local (fc00::/7)
    if ((h[0] & 0xfe00) === 0xfc00) return true;
    // Link-local (fe80::/10)
    if ((h[0] & 0xffc0) === 0xfe80) return true;
    // Site-local (fec0::/10)
    if ((h[0] & 0xffc0) === 0xfec0) return true;
    // Multicast (ff00::/8)
    if ((h[0] & 0xff00) === 0xff00) return true;
    return false;
  }
  return true;
}

export function sanitizeRelayHeaders(
  headers?: Record<string, string>
): Record<string, string> | undefined {
  if (!headers) return undefined;
  const entries = Object.entries(headers);
  if (entries.length > 40) {
    throw new Error('Too many custom headers (max 40)');
  }
  const clean: Record<string, string> = {};
  for (const [rawKey, rawVal] of entries) {
    const key = String(rawKey).trim();
    const val = String(rawVal);
    if (!HTTP_HEADER_TOKEN_PATTERN.test(key) || key.length > 128) {
      throw new Error(`Invalid HTTP header name: ${key.slice(0, 32)}`);
    }
    if (CONTROL_CHAR_PATTERN.test(val) || val.length > 4096) {
      throw new Error(`Invalid HTTP header value for ${key}`);
    }
    const low = key.toLowerCase();
    if (low === 'host' || low === 'connection' || low === 'proxy-authorization' || low === 'content-length') {
      continue;
    }
    clean[key] = val;
  }
  return clean;
}

export async function validateOutboundUrl(urlStr: string, allowPrivate = false): Promise<string> {
  const cleaned = urlStr.trim();
  let parsed: URL;
  try {
    parsed = new URL(cleaned);
  } catch {
    throw new Error('Invalid URL format');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http:// and https:// URLs are permitted');
  }
  const hostname = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!hostname) {
    throw new Error('URL must contain a valid hostname');
  }
  if (allowPrivate) {
    return cleaned;
  }

  if (
    hostname === 'localhost' ||
    hostname === 'metadata' ||
    hostname === 'metadata.google.internal' ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.localhost')
  ) {
    throw new Error(`Blocked internal hostname: ${hostname}`);
  }

  if (net.isIP(hostname)) {
    if (isBlockedIpAddress(hostname)) {
      throw new Error(`Blocked non-public IP address: ${hostname}`);
    }
    return cleaned;
  }

  const records = await dns.lookup(hostname, { all: true });
  if (!records || records.length === 0) {
    throw new Error(`No DNS records found for ${hostname}`);
  }
  for (const rec of records) {
    if (isBlockedIpAddress(rec.address)) {
      throw new Error(`Blocked resolved private/internal IP (${rec.address}) for ${hostname}`);
    }
  }
  return cleaned;
}

export function validateDiscordWebhookUrl(urlStr: string): string {
  const cleaned = urlStr.trim();
  if (!cleaned) return '';
  let parsed: URL;
  try {
    parsed = new URL(cleaned);
  } catch {
    throw new Error('Invalid Discord webhook URL');
  }
  const allowedHosts = new Set([
    'discord.com',
    'ptb.discord.com',
    'canary.discord.com',
    'discordapp.com',
  ]);
  if (
    parsed.protocol !== 'https:' ||
    !allowedHosts.has(parsed.hostname.toLowerCase()) ||
    !parsed.pathname.startsWith('/api/webhooks/')
  ) {
    throw new Error('Discord webhook URL must be https://discord.com/api/webhooks/...');
  }
  return cleaned;
}

class BoundedRateLimiter {
  private readonly maxBuckets = 5000;
  private buckets = new Map<string, number[]>();

  check(key: string, limit: number, windowMs = 60_000): { allowed: boolean; retryAfterSec: number } {
    const now = Date.now();
    const cutoff = now - windowMs;
    let list = this.buckets.get(key);
    if (!list) {
      list = [];
      this.buckets.set(key, list);
      while (this.buckets.size > this.maxBuckets) {
        const oldest = this.buckets.keys().next().value;
        if (!oldest) break;
        this.buckets.delete(oldest);
      }
    } else {
      this.buckets.delete(key);
      this.buckets.set(key, list);
    }

    while (list.length > 0 && list[0] <= cutoff) {
      list.shift();
    }

    if (list.length >= limit) {
      const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - list[0])) / 1000));
      return { allowed: false, retryAfterSec };
    }

    list.push(now);
    return { allowed: true, retryAfterSec: 0 };
  }
}

const MAX_RELAY_RESPONSE_BODY_BYTES = 131072; // 128 KB hard cap for untruncated relay responses
const DEFAULT_SOCKET_READ_BYTES = 32768;
const GEOIP_CACHE_MAX_ENTRIES = 5000;
const GEOIP_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const geoIpCache = new Map<string, { country: string | null; expiresAt: number }>();
const geoIpInFlight = new Map<string, Promise<string | null>>();

function normalizeIso2(val: unknown): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim().toUpperCase();
  return /^[A-Z]{2}$/.test(trimmed) ? trimmed : null;
}

export async function lookupIpCountry(ipOrHost: string | null | undefined): Promise<string | null> {
  const clean = (ipOrHost || '').trim();
  if (!clean || !net.isIP(clean) || isBlockedIpAddress(clean)) return null;

  const now = Date.now();
  const cached = geoIpCache.get(clean);
  if (cached && cached.expiresAt > now) {
    geoIpCache.delete(clean);
    geoIpCache.set(clean, cached);
    return cached.country;
  }

  const existing = geoIpInFlight.get(clean);
  if (existing) return existing;

  const task = (async (): Promise<string | null> => {
    const fetchWithTimeout = async (url: string, timeoutMs: number): Promise<unknown | null> => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await fetch(url, {
          signal: controller.signal,
          headers: { Accept: 'application/json', 'User-Agent': 'IPcraze/1.0' },
          cache: 'no-store',
        });
        if (!res.ok) return null;
        return await res.json();
      } catch {
        return null;
      } finally {
        clearTimeout(timer);
      }
    };

    let country: string | null = null;
    const primary = (await fetchWithTimeout(
      `https://api.country.is/${encodeURIComponent(clean)}`,
      1500
    )) as Record<string, unknown> | null;
    country = normalizeIso2(primary?.country);

    if (!country) {
      const fallback = (await fetchWithTimeout(
        `http://ip-api.com/json/${encodeURIComponent(clean)}?fields=status,countryCode`,
        1500
      )) as Record<string, unknown> | null;
      if (fallback?.status === 'success') {
        country = normalizeIso2(fallback.countryCode);
      }
    }

    geoIpCache.set(clean, { country, expiresAt: Date.now() + GEOIP_CACHE_TTL_MS });
    while (geoIpCache.size > GEOIP_CACHE_MAX_ENTRIES) {
      const oldest = geoIpCache.keys().next().value;
      if (!oldest) break;
      geoIpCache.delete(oldest);
    }
    return country;
  })().finally(() => {
    geoIpInFlight.delete(clean);
  });

  geoIpInFlight.set(clean, task);
  return task;
}

export function extractExitInfo(rawBody: string): { exitIp: string | null; country: string | null } {
  const snippet = rawBody.trim().slice(0, 512);
  try {
    const parsed = JSON.parse(snippet) as Record<string, unknown>;
    const ipVal = parsed.ip ?? parsed.origin ?? parsed.query;
    const countryVal =
      parsed.country ?? parsed.country_code ?? parsed.countryCode ?? parsed.cc ?? parsed.loc;
    const exitIp =
      typeof ipVal === 'string' && ipVal.length > 0 ? ipVal.split(',')[0].trim() : null;
    const country = normalizeIso2(countryVal);
    return { exitIp, country };
  } catch {
    // Fallback regex (including Cloudflare /cdn-cgi/trace format: ip=x.x.x.x / loc=US)
  }
  const match = snippet.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/);
  const locMatch = snippet.match(/(?:^|\n)loc=([A-Z]{2})(?:\r?\n|$)/i);
  return {
    exitIp: match ? match[0] : null,
    country: locMatch ? normalizeIso2(locMatch[1]) : null,
  };
}

export function decodeChunkedBuffer(rawBody: Buffer): Buffer {
  const chunks: Buffer[] = [];
  let offset = 0;
  const len = rawBody.length;

  while (offset < len) {
    const lineEnd = rawBody.indexOf('\r\n', offset);
    if (lineEnd === -1) {
      // Partial trailing data without terminator; stop cleanly if chunks already decoded
      if (chunks.length === 0) return rawBody;
      break;
    }
    const sizeLine = rawBody.subarray(offset, lineEnd).toString('ascii').trim();
    if (!sizeLine) {
      offset = lineEnd + 2;
      continue;
    }
    const semi = sizeLine.indexOf(';');
    const hexPart = (semi >= 0 ? sizeLine.slice(0, semi) : sizeLine).trim();
    if (!/^[0-9a-fA-F]+$/.test(hexPart)) {
      return chunks.length > 0 ? Buffer.concat(chunks) : rawBody;
    }
    const chunkSize = Number.parseInt(hexPart, 16);
    offset = lineEnd + 2;

    if (chunkSize === 0) {
      break;
    }

    const available = len - offset;
    if (available <= 0) break;
    const take = Math.min(chunkSize, available);
    chunks.push(rawBody.subarray(offset, offset + take));
    offset += take;

    // Skip trailing CRLF after chunk payload
    if (offset + 1 < len && rawBody[offset] === 0x0d && rawBody[offset + 1] === 0x0a) {
      offset += 2;
    } else if (offset < len && rawBody[offset] === 0x0a) {
      offset += 1;
    }
  }

  return chunks.length > 0 ? Buffer.concat(chunks) : Buffer.alloc(0);
}

export function decompressBodyBuffer(body: Buffer, contentEncoding?: string): Buffer {
  if (!body.length || !contentEncoding) return body;
  const encodings = contentEncoding
    .toLowerCase()
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .reverse();

  let current = body;
  const maxOutputLength = MAX_RELAY_RESPONSE_BODY_BYTES + 32768;

  for (const enc of encodings) {
    if (enc === 'identity') continue;
    try {
      if (enc === 'gzip' || enc === 'x-gzip') {
        current = zlib.gunzipSync(current, { maxOutputLength });
      } else if (enc === 'deflate') {
        try {
          current = zlib.inflateSync(current, { maxOutputLength });
        } catch {
          current = zlib.inflateRawSync(current, { maxOutputLength });
        }
      } else if (enc === 'br') {
        current = zlib.brotliDecompressSync(current, { maxOutputLength });
      }
    } catch {
      // If upstream truncated or sent invalid compressed bytes, keep best-effort buffer
      return current;
    }
  }
  return current;
}

function truncateUtf8ToBytes(text: string, maxBytes: number): { value: string; truncated: boolean } {
  const buf = Buffer.from(text, 'utf8');
  if (buf.length <= maxBytes) {
    return { value: text, truncated: false };
  }
  // Slice byte-safely without splitting a multi-byte UTF-8 sequence
  let end = maxBytes;
  while (end > 0 && (buf[end] & 0xc0) === 0x80) {
    end -= 1;
  }
  return { value: buf.subarray(0, end).toString('utf8'), truncated: true };
}

export function parseHttpResponse(raw: Buffer | string): {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
  bodyBytes: number;
} {
  const rawBuf = typeof raw === 'string' ? Buffer.from(raw, 'utf8') : raw;
  let sepIndex = rawBuf.indexOf('\r\n\r\n');
  let sepLen = 4;
  if (sepIndex < 0) {
    sepIndex = rawBuf.indexOf('\n\n');
    sepLen = 2;
  }

  const headerPart = (sepIndex >= 0 ? rawBuf.subarray(0, sepIndex) : rawBuf).toString('latin1');
  const rawBodyBuf = sepIndex >= 0 ? rawBuf.subarray(sepIndex + sepLen) : Buffer.alloc(0);
  const lines = headerPart.split(/\r?\n/);
  const statusMatch = lines[0]?.match(/HTTP\/\d(?:\.\d)?\s+(\d{3})/);
  const statusCode = statusMatch ? Number(statusMatch[1]) : 0;

  // Parse all upstream headers (up to 128) so Transfer-Encoding / Content-Encoding are never missed
  const allHeaders: Record<string, string> = {};
  for (let i = 1; i < lines.length && i <= 128; i += 1) {
    const colon = lines[i].indexOf(':');
    if (colon > 0) {
      const key = lines[i].slice(0, colon).trim().toLowerCase();
      const val = lines[i].slice(colon + 1).trim();
      if (key) {
        allHeaders[key] = allHeaders[key] ? `${allHeaders[key]}, ${val}` : val;
      }
    }
  }

  let bodyBuf = rawBodyBuf;
  const transferEncoding = allHeaders['transfer-encoding']?.toLowerCase() || '';
  if (transferEncoding.includes('chunked')) {
    bodyBuf = decodeChunkedBuffer(bodyBuf);
  }

  const contentEncoding = allHeaders['content-encoding'];
  if (contentEncoding) {
    bodyBuf = decompressBodyBuffer(bodyBuf, contentEncoding);
  }

  // Expose a compact header subset (up to 32) while preserving key transport/content headers
  const headers: Record<string, string> = {};
  const priorityKeys = [
    'content-type',
    'content-length',
    'content-encoding',
    'transfer-encoding',
    'location',
    'cache-control',
    'retry-after',
    'etag',
    'date',
    'server',
  ];
  for (const pk of priorityKeys) {
    if (allHeaders[pk] !== undefined) headers[pk] = allHeaders[pk];
  }
  for (const [k, v] of Object.entries(allHeaders)) {
    if (Object.keys(headers).length >= 32) break;
    if (headers[k] === undefined) headers[k] = v;
  }

  return {
    statusCode,
    headers,
    body: bodyBuf.toString('utf8'),
    bodyBytes: bodyBuf.length,
  };
}

function isHttpMessageComplete(buf: Buffer): boolean {
  const sepIndex = buf.indexOf('\r\n\r\n');
  if (sepIndex < 0) return false;
  const headerText = buf.subarray(0, sepIndex).toString('latin1');
  const bodyPart = buf.subarray(sepIndex + 4);
  if (/^transfer-encoding:\s*[^\r\n]*chunked/im.test(headerText)) {
    return (
      bodyPart.indexOf('\r\n0\r\n\r\n') >= 0 ||
      (bodyPart.length >= 5 && bodyPart.subarray(0, 5).equals(Buffer.from('0\r\n\r\n')))
    );
  }
  const clMatch = headerText.match(/^content-length:\s*(\d+)/im);
  if (clMatch) {
    const expected = Number(clMatch[1]);
    if (Number.isFinite(expected) && expected >= 0) {
      return bodyPart.length >= expected;
    }
  }
  return false;
}

async function performProxiedHttpRequest(options: {
  protocol: ProxyProtocol;
  proxyHost: string;
  proxyPort: number;
  proxyUsername?: string;
  proxyPassword?: string;
  targetUrl: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs: number;
  maxResponseBytes?: number;
}): Promise<{
  statusCode: number;
  headers: Record<string, string>;
  body: string;
  bodyBytes: number;
  latencyMs: number;
}> {
  if (CONTROL_CHAR_PATTERN.test(options.targetUrl)) {
    throw new Error('Invalid control characters in target_url');
  }
  const target = new URL(options.targetUrl);
  const isTargetHttps = target.protocol === 'https:';
  const targetHost = target.hostname;
  const targetPort = target.port ? Number(target.port) : isTargetHttps ? 443 : 80;
  const method = (options.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'POST' && method !== 'HEAD') {
    throw new Error('Unsupported HTTP method; only GET, POST, and HEAD are allowed');
  }
  const sanitizedHeaders = sanitizeRelayHeaders(options.headers);
  const pathAndQuery = `${target.pathname || '/'}${target.search || ''}`;
  const maxReadBytes = Math.min(
    MAX_RELAY_RESPONSE_BODY_BYTES + 32768,
    Math.max(DEFAULT_SOCKET_READ_BYTES, options.maxResponseBytes ?? DEFAULT_SOCKET_READ_BYTES)
  );

  const started = Date.now();

  return new Promise((resolve, reject) => {
    let settled = false;
    let rawSocket: net.Socket | tls.TLSSocket | null = null;

    const cleanup = () => {
      if (rawSocket && !rawSocket.destroyed) {
        rawSocket.destroy();
      }
    };

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        cleanup();
        reject(new Error(`Timeout after ${options.timeoutMs}ms`));
      }
    }, options.timeoutMs);

    const finishOk = (rawResponse: Buffer) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      const parsed = parseHttpResponse(rawResponse);
      if (parsed.statusCode <= 0) {
        reject(new Error('Invalid HTTP response from upstream'));
        return;
      }
      resolve({
        statusCode: parsed.statusCode,
        headers: parsed.headers,
        body: parsed.body,
        bodyBytes: parsed.bodyBytes,
        latencyMs: Math.max(1, Date.now() - started),
      });
    };

    const finishErr = (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      reject(err);
    };

    const buildHttpPayload = (useAbsoluteForm: boolean): string => {
      const reqPath = useAbsoluteForm ? options.targetUrl : pathAndQuery;
      const callerHeaderKeys = new Set(
        Object.keys(sanitizedHeaders || {}).map((k) => k.toLowerCase())
      );
      const lines = [`${method} ${reqPath} HTTP/1.1`, `Host: ${target.host}`];
      if (!callerHeaderKeys.has('user-agent')) {
        lines.push('User-Agent: IPcraze/1.0');
      }
      if (!callerHeaderKeys.has('accept')) {
        lines.push('Accept: */*');
      }
      if (!callerHeaderKeys.has('accept-encoding')) {
        lines.push('Accept-Encoding: identity');
      }
      lines.push('Connection: close');
      if (
        useAbsoluteForm &&
        options.proxyUsername !== undefined &&
        options.proxyPassword !== undefined
      ) {
        const creds = Buffer.from(
          `${options.proxyUsername}:${options.proxyPassword}`,
          'utf8'
        ).toString('base64');
        lines.push(`Proxy-Authorization: Basic ${creds}`);
      }
      if (sanitizedHeaders) {
        for (const [k, v] of Object.entries(sanitizedHeaders)) {
          lines.push(`${k}: ${v}`);
        }
      }
      if (options.body && method !== 'GET' && method !== 'HEAD') {
        const bodyBuf = Buffer.from(options.body, 'utf8');
        lines.push(`Content-Length: ${bodyBuf.length}`);
        return `${lines.join('\r\n')}\r\n\r\n${options.body}`;
      }
      return `${lines.join('\r\n')}\r\n\r\n`;
    };

    const attachResponseReader = (stream: net.Socket | tls.TLSSocket) => {
      const chunks: Buffer[] = [];
      let totalBytes = 0;

      stream.on('data', (chunk: Buffer) => {
        if (settled) return;
        const remaining = maxReadBytes - totalBytes;
        if (remaining > 0) {
          const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
          chunks.push(slice);
          totalBytes += slice.length;
        }
        if (totalBytes >= maxReadBytes) {
          finishOk(Buffer.concat(chunks, totalBytes));
          return;
        }
        if (method === 'HEAD') {
          const combined = Buffer.concat(chunks, totalBytes);
          if (combined.indexOf('\r\n\r\n') >= 0) {
            finishOk(combined);
          }
          return;
        }
        const combined = Buffer.concat(chunks, totalBytes);
        if (isHttpMessageComplete(combined)) {
          finishOk(combined);
        }
      });
      stream.on('end', () => finishOk(Buffer.concat(chunks, totalBytes)));
      stream.on('error', (err) => {
        // Some proxies reset TCP right after delivering a complete HTTP body
        if (totalBytes > 0) {
          const combined = Buffer.concat(chunks, totalBytes);
          if (combined.indexOf('\r\n\r\n') >= 0) {
            finishOk(combined);
            return;
          }
        }
        finishErr(err);
      });
    };

    const upgradeToTlsIfNeeded = (baseSocket: net.Socket) => {
      if (!isTargetHttps) {
        attachResponseReader(baseSocket);
        baseSocket.write(buildHttpPayload(false));
        return;
      }
      const tlsSocket = tls.connect({
        socket: baseSocket,
        servername: targetHost,
        rejectUnauthorized: false,
      });
      rawSocket = tlsSocket;
      tlsSocket.once('secureConnect', () => {
        attachResponseReader(tlsSocket);
        tlsSocket.write(buildHttpPayload(false));
      });
      tlsSocket.once('error', (err) => finishErr(err));
    };

    const tcp = net.connect(options.proxyPort, options.proxyHost);
    rawSocket = tcp;
    tcp.setTimeout(options.timeoutMs);
    tcp.once('timeout', () => finishErr(new Error('Socket timeout')));
    tcp.once('error', (err) => finishErr(err));

    tcp.once('connect', () => {
      if (options.protocol === 'socks4') {
        let buf = Buffer.alloc(0);
        const onSocks4 = (chunk: Buffer) => {
          buf = Buffer.concat([buf, chunk]);
          if (buf.length > 1024) {
            tcp.removeListener('data', onSocks4);
            finishErr(new Error('SOCKS4 handshake response exceeded limit'));
            return;
          }
          if (buf.length >= 8) {
            tcp.removeListener('data', onSocks4);
            if (buf[1] !== 0x5a) {
              finishErr(new Error(`SOCKS4 connect rejected (${buf[1]})`));
              return;
            }
            upgradeToTlsIfNeeded(tcp);
          }
        };
        tcp.on('data', onSocks4);
        if (net.isIPv4(targetHost)) {
          const octets = targetHost.split('.').map((n) => Number(n));
          const req = Buffer.alloc(9);
          req[0] = 0x04;
          req[1] = 0x01;
          req.writeUInt16BE(targetPort, 2);
          req[4] = octets[0];
          req[5] = octets[1];
          req[6] = octets[2];
          req[7] = octets[3];
          req[8] = 0x00;
          tcp.write(req);
        } else {
          // SOCKS4a domain tunnel
          const domainBuf = Buffer.from(targetHost, 'utf8');
          const req = Buffer.alloc(10 + domainBuf.length);
          req[0] = 0x04;
          req[1] = 0x01;
          req.writeUInt16BE(targetPort, 2);
          req[4] = 0x00;
          req[5] = 0x00;
          req[6] = 0x00;
          req[7] = 0x01;
          req[8] = 0x00;
          domainBuf.copy(req, 9);
          req[9 + domainBuf.length] = 0x00;
          tcp.write(req);
        }
        return;
      }

      if (options.protocol === 'socks5') {
        const hasCreds =
          options.proxyUsername !== undefined && options.proxyPassword !== undefined;
        let stage: 'greeting' | 'auth' | 'connect' = 'greeting';
        let buf = Buffer.alloc(0);

        const sendSocks5Connect = () => {
          stage = 'connect';
          const hostBuf = Buffer.from(targetHost, 'utf8');
          const req = Buffer.alloc(7 + hostBuf.length);
          req[0] = 0x05;
          req[1] = 0x01;
          req[2] = 0x00;
          req[3] = 0x03;
          req[4] = hostBuf.length;
          hostBuf.copy(req, 5);
          req.writeUInt16BE(targetPort, 5 + hostBuf.length);
          tcp.write(req);
        };

        const onSocksData = (chunk: Buffer) => {
          buf = Buffer.concat([buf, chunk]);
          if (buf.length > 1024) {
            tcp.removeListener('data', onSocksData);
            finishErr(new Error('SOCKS5 handshake response exceeded limit'));
            return;
          }
          if (stage === 'greeting' && buf.length >= 2) {
            const methodChoice = buf[1];
            if (buf[0] !== 0x05 || methodChoice === 0xff) {
              tcp.removeListener('data', onSocksData);
              finishErr(new Error('SOCKS5 auth rejected'));
              return;
            }
            buf = buf.subarray(2);
            if (methodChoice === 0x02 && hasCreds) {
              stage = 'auth';
              const uBuf = Buffer.from(options.proxyUsername || '', 'utf8');
              const pBuf = Buffer.from(options.proxyPassword || '', 'utf8');
              const authReq = Buffer.alloc(3 + uBuf.length + pBuf.length);
              authReq[0] = 0x01;
              authReq[1] = uBuf.length;
              uBuf.copy(authReq, 2);
              authReq[2 + uBuf.length] = pBuf.length;
              pBuf.copy(authReq, 3 + uBuf.length);
              tcp.write(authReq);
            } else {
              sendSocks5Connect();
            }
          }
          if (stage === 'auth' && buf.length >= 2) {
            if (buf[1] !== 0x00) {
              tcp.removeListener('data', onSocksData);
              finishErr(new Error('SOCKS5 username/password rejected'));
              return;
            }
            buf = buf.subarray(2);
            sendSocks5Connect();
          }
          if (stage === 'connect' && buf.length >= 4) {
            if (buf[1] !== 0x00) {
              tcp.removeListener('data', onSocksData);
              finishErr(new Error(`SOCKS5 connect error code ${buf[1]}`));
              return;
            }
            let expectedLen = 4;
            if (buf[3] === 0x01) expectedLen = 10;
            else if (buf[3] === 0x03 && buf.length >= 5) expectedLen = 7 + buf[4];
            else if (buf[3] === 0x04) expectedLen = 22;
            if (buf.length >= expectedLen) {
              tcp.removeListener('data', onSocksData);
              upgradeToTlsIfNeeded(tcp);
            }
          }
        };

        tcp.on('data', onSocksData);
        tcp.write(
          hasCreds ? Buffer.from([0x05, 0x02, 0x00, 0x02]) : Buffer.from([0x05, 0x01, 0x00])
        );
        return;
      }

      if (!isTargetHttps && options.protocol === 'http') {
        attachResponseReader(tcp);
        tcp.write(buildHttpPayload(true));
        return;
      }

      let connectBuf = '';
      const onConnectData = (chunk: Buffer) => {
        connectBuf += chunk.toString('utf8');
        if (connectBuf.length > 16384) {
          tcp.removeListener('data', onConnectData);
          finishErr(new Error('Upstream CONNECT response header too large'));
          return;
        }
        const headerEnd = connectBuf.indexOf('\r\n\r\n');
        if (headerEnd >= 0) {
          tcp.removeListener('data', onConnectData);
          const statusLine = connectBuf.slice(0, connectBuf.indexOf('\r\n'));
          if (!/\s200\b/.test(statusLine)) {
            finishErr(new Error(`CONNECT failed: ${statusLine}`));
            return;
          }
          upgradeToTlsIfNeeded(tcp);
        }
      };

      const connectLines = [
        `CONNECT ${targetHost}:${targetPort} HTTP/1.1`,
        `Host: ${targetHost}:${targetPort}`,
        'Proxy-Connection: keep-alive',
      ];
      if (options.proxyUsername !== undefined && options.proxyPassword !== undefined) {
        const creds = Buffer.from(
          `${options.proxyUsername}:${options.proxyPassword}`,
          'utf8'
        ).toString('base64');
        connectLines.push(`Proxy-Authorization: Basic ${creds}`);
      }
      tcp.on('data', onConnectData);
      tcp.write(`${connectLines.join('\r\n')}\r\n\r\n`);
    });
  });
}

class ProxyPoolEngine {
  private proxies = new Map<string, ProxyRecord>();
  private proxyAuth = new Map<string, [string, string]>();
  private quarantine = new Map<string, number>();
  private stickySessions = new Map<string, StickyBinding>();
  private events: AuditEvent[] = [];
  private tenantsById = new Map<string, InternalTenant>();
  private tenantHashToId = new Map<string, string>();
  private tenantUserIdToId = new Map<string, string>();
  private adminApiKeys = new Map<string, InternalApiKey>();
  private adminKeyHashToId = new Map<string, string>();
  private rateLimiter = new BoundedRateLimiter();

  private echoUrl = process.env.ECHO_URL || 'https://api.ipify.org?format=json';
  private echoMode: EchoMode =
    process.env.ECHO_VALIDATION_MODE === 'http' || process.env.ECHO_VALIDATION_MODE === 'https'
      ? process.env.ECHO_VALIDATION_MODE
      : 'auto';
  private tenantMode: TenantMode = process.env.TENANT_MODE === 'team' ? 'team' : 'personal';
  private poolVisibility: PoolVisibility =
    process.env.POOL_VISIBILITY === 'authenticated' ? 'authenticated' : 'admin_only';
  private exposeSources = process.env.EXPOSE_SOURCES === 'true';
  private validationTimeoutSec = Number(process.env.VALIDATION_TIMEOUT_SEC || 4.0);
  private maxConcurrency = Number(process.env.MAX_CONCURRENCY || 35);
  private minPoolSize = Number(process.env.MIN_POOL_SIZE || 12);
  private maxPoolSize = Number(process.env.MAX_POOL_SIZE || 150);
  private quarantineTtlSec = Number(process.env.QUARANTINE_TTL_SEC || 900);
  private inactiveTtlDays = Number(process.env.INACTIVE_TTL_DAYS || 90);
  private autoEvictInactive = process.env.AUTO_EVICT_INACTIVE !== 'false';
  private healthSweepIntervalSec = Number(process.env.HEALTH_SWEEP_INTERVAL_SEC || 600);
  private tenantRpmLimit = Number(process.env.TENANT_RPM_LIMIT || 120);
  private selfServiceRpmLimit = Number(process.env.SELF_SERVICE_RPM_LIMIT || 12);
  private maxTenants = Number(process.env.MAX_TENANTS || 500);
  private sessionTtlSec = Number(process.env.SESSION_TTL_SEC || 900);
  private allowPrivateRelay = process.env.ALLOW_PRIVATE_RELAY === 'true';
  private telegramBotToken = process.env.TELEGRAM_BOT_TOKEN || '';
  private telegramChatId = process.env.TELEGRAM_CHAT_ID || '';
  private discordWebhookUrl = process.env.DISCORD_WEBHOOK_URL || '';
  private alertCooldownMs = Number(process.env.ALERT_COOLDOWN_SEC || 900) * 1000;
  private enabledProtocols: ProxyProtocol[] = ['http', 'https', 'socks4', 'socks5'];
  private enabledSources: string[] = [...DEFAULT_PROXY_SOURCES];
  private manualSourceHistory = new Map<string, Set<string>>();

  // Paid Team Mode billing configuration (defaults to FREE for forkers & pip users)
  private chargeForTeamMode = process.env.CHARGE_FOR_TEAM_MODE === 'true';
  private teamPriceMonthly = Math.max(0.5, Number(process.env.TEAM_PRICE_MONTHLY || 2.0));
  private teamPriceYearly = Math.max(1.0, Number(process.env.TEAM_PRICE_YEARLY || 20.0));
  private teamCurrency = (process.env.TEAM_CURRENCY || 'USD').trim().toUpperCase().slice(0, 3) || 'USD';
  private planGraceDays = Math.min(30, Math.max(0, Math.round(Number(process.env.PLAN_GRACE_DAYS || 3))));
  private enabledPaymentProviders: PaymentProvider[] = parseEnvPaymentProviders();
  private adsEnabled =
    process.env.ADS_ENABLED === 'true' || process.env.NEXT_PUBLIC_ADS_ENABLED === 'true';
  private adsProvider: AdsProvider = VALID_ADS_PROVIDERS.includes(
    (process.env.ADS_PROVIDER || process.env.NEXT_PUBLIC_ADS_PROVIDER || '') as AdsProvider
  )
    ? ((process.env.ADS_PROVIDER || process.env.NEXT_PUBLIC_ADS_PROVIDER) as AdsProvider)
    : sanitizeAdsenseClient(
          process.env.ADSENSE_CLIENT || process.env.NEXT_PUBLIC_ADSENSE_CLIENT || ''
        )
      ? 'adsense'
      : sanitizeSafeHttpsUrl(
            process.env.CUSTOM_AD_URL || process.env.NEXT_PUBLIC_SPONSOR_URL || ''
          )
        ? 'custom'
        : 'none';
  private adsHideForPaidTenants = process.env.ADS_HIDE_FOR_PAID_TENANTS !== 'false';
  private adsenseClient = sanitizeAdsenseClient(
    process.env.ADSENSE_CLIENT || process.env.NEXT_PUBLIC_ADSENSE_CLIENT || ''
  );
  private adsenseSlotTop = sanitizeAdSlot(
    process.env.ADSENSE_SLOT_TOP || process.env.NEXT_PUBLIC_ADSENSE_SLOT_TOP || ''
  );
  private adsenseSlotBottom = sanitizeAdSlot(
    process.env.ADSENSE_SLOT_BOTTOM || process.env.NEXT_PUBLIC_ADSENSE_SLOT_BOTTOM || ''
  );
  private customAdBadge = (
    process.env.CUSTOM_AD_BADGE ||
    process.env.NEXT_PUBLIC_SPONSOR_BADGE ||
    'Sponsored'
  )
    .trim()
    .slice(0, 24);
  private customAdTitle = (
    process.env.CUSTOM_AD_TITLE ||
    process.env.NEXT_PUBLIC_SPONSOR_TITLE ||
    ''
  )
    .trim()
    .slice(0, 90);
  private customAdDescription = (
    process.env.CUSTOM_AD_DESCRIPTION ||
    process.env.NEXT_PUBLIC_SPONSOR_DESCRIPTION ||
    ''
  )
    .trim()
    .slice(0, 200);
  private customAdCta = (
    process.env.CUSTOM_AD_CTA ||
    process.env.NEXT_PUBLIC_SPONSOR_CTA ||
    'Learn More'
  )
    .trim()
    .slice(0, 32);
  private customAdUrl = sanitizeSafeHttpsUrl(
    process.env.CUSTOM_AD_URL || process.env.NEXT_PUBLIC_SPONSOR_URL || ''
  );
  private customAdImageUrl = sanitizeSafeHttpsUrl(
    process.env.CUSTOM_AD_IMAGE_URL || process.env.NEXT_PUBLIC_SPONSOR_IMAGE_URL || ''
  );

  private pendingCheckouts = new Map<string, PendingCheckoutIntent>();
  private processedPaymentRefs = new Set<string>();
  private completedCheckoutResults = new Map<string, TenantCreateResponse>();
  private reinstatementGrants = new Map<string, ReinstatementGrant>();
  private pendingEmails: PendingEmailItem[] = [];
  private replenishCooldowns = new Map<string, number>();
  private evictionReports = new Map<string, Map<string, number>>();
  private callerAvoidedProxies = new Map<string, Map<string, number>>();
  private relayFailureStreaks = new Map<string, number>();

  private totalLeases = 0;
  private totalEvictions = 0;
  private totalRelays = 0;
  private successfulRelays = 0;
  private replenishPromise: Promise<number> | null = null;
  private sweepPromise: Promise<{ checked: number; evicted: number; admitted: number }> | null =
    null;
  private lastReplenishAt: string | null = null;
  private lastBgReplenishTriggerTs = 0;
  private neonSyncTimer: ReturnType<typeof setTimeout> | null = null;
  private lastNeonSyncTs = 0;
  private lastAlertTs = 0;
  private hostPublicIp: string | null = null;
  private stateFilePath: string;
  private sweepTimer: ReturnType<typeof setInterval> | null = null;
  private neonReadyPromise: Promise<void> | null = null;
  private neonHydrated = false;

  constructor() {
    const configuredPath = process.env.STATE_FILE_PATH;
    this.stateFilePath =
      configuredPath !== undefined
        ? configuredPath.trim()
        : path.join(process.cwd(), '.data', 'ipcraze-state.json');
    this.restorePersistedState();
    this.syncCsvLedger();
    this.scheduleSweepTimer();
    ensureKeepAwakeStarted();
    const isBuildPhase = process.env.NEXT_PHASE === 'phase-production-build';
    if (!isBuildPhase && process.env.NODE_ENV !== 'test' && isNeonConfigured()) {
      this.neonReadyPromise = this.hydrateFromNeon();
    }
  }

  async ready(): Promise<void> {
    if (this.neonHydrated) return;
    if (!isNeonConfigured()) {
      this.neonHydrated = true;
      return;
    }
    if (!this.neonReadyPromise) {
      this.neonReadyPromise = this.hydrateFromNeon();
    }
    await this.neonReadyPromise;
  }

  private async hydrateFromNeon(): Promise<void> {
    try {
      const remote = await loadStateFromNeon<PersistedState>();
      if (remote && typeof remote === 'object') {
        this.applyPersistedState(remote);
        this.syncCsvLedger();
      }
    } finally {
      this.neonHydrated = true;
    }
  }

  getNeonStatus(): NeonPersistenceStatus {
    return getNeonPersistenceStatus();
  }

  async syncToNeonNow(): Promise<{ ok: boolean; syncedAt: string | null; error: string | null }> {
    const payload = this.buildPersistedState();
    const res = await saveStateToNeon(payload);
    if (res.ok) {
      this.recordEvent('workspace', 'Synced IPcraze state to Neon PostgreSQL');
    }
    return res;
  }

  async reloadFromNeon(): Promise<{
    loaded: boolean;
    tenants: number;
    proxies: number;
    status: NeonPersistenceStatus;
  }> {
    const remote = await loadStateFromNeon<PersistedState>();
    if (remote && typeof remote === 'object') {
      this.tenantsById.clear();
      this.tenantHashToId.clear();
      this.tenantUserIdToId.clear();
      this.adminApiKeys.clear();
      this.adminKeyHashToId.clear();
      this.proxies.clear();
      this.proxyAuth.clear();
      this.quarantine.clear();
      this.processedPaymentRefs.clear();
      this.applyPersistedState(remote);
      this.syncCsvLedger();
      this.recordEvent('workspace', 'Reloaded IPcraze state from Neon PostgreSQL');
      return {
        loaded: true,
        tenants: this.tenantsById.size,
        proxies: this.proxies.size,
        status: getNeonPersistenceStatus(),
      };
    }
    return {
      loaded: false,
      tenants: this.tenantsById.size,
      proxies: this.proxies.size,
      status: getNeonPersistenceStatus(),
    };
  }

  private scheduleSweepTimer() {
    if (this.sweepTimer) {
      clearInterval(this.sweepTimer);
      this.sweepTimer = null;
    }
    const isBuildPhase = process.env.NEXT_PHASE === 'phase-production-build';
    if (isBuildPhase || process.env.NODE_ENV === 'test' || this.healthSweepIntervalSec <= 0) {
      return;
    }
    const ms = Math.max(30, this.healthSweepIntervalSec) * 1000;
    this.sweepTimer = setInterval(() => {
      void this.runHealthSweep().catch(() => {
        // Sweep errors are already logged to audit stream
      });
    }, ms);
    if (typeof this.sweepTimer.unref === 'function') {
      this.sweepTimer.unref();
    }
  }

  private restorePersistedState() {
    if (!this.stateFilePath) return;
    try {
      if (!fs.existsSync(this.stateFilePath)) return;
      const raw = fs.readFileSync(this.stateFilePath, 'utf8');
      const parsed = JSON.parse(raw) as PersistedState;
      this.applyPersistedState(parsed);
    } catch {
      // Corrupt or unreadable state falls back cleanly to defaults
    }
  }

  private applyPersistedState(parsed: PersistedState) {
    try {
      const c = parsed.config;
      if (c && typeof c === 'object') {
        if (typeof c.echoUrl === 'string') this.echoUrl = c.echoUrl;
        if (c.echoMode === 'auto' || c.echoMode === 'http' || c.echoMode === 'https') {
          this.echoMode = c.echoMode;
        }
        if (c.tenantMode === 'personal' || c.tenantMode === 'team') {
          this.tenantMode = c.tenantMode;
        }
        if (c.poolVisibility === 'admin_only' || c.poolVisibility === 'authenticated') {
          this.poolVisibility = c.poolVisibility;
        }
        if (typeof c.exposeSources === 'boolean') this.exposeSources = c.exposeSources;
        if (typeof c.validationTimeoutSec === 'number') {
          this.validationTimeoutSec = c.validationTimeoutSec;
        }
        if (typeof c.maxConcurrency === 'number') this.maxConcurrency = c.maxConcurrency;
        if (typeof c.minPoolSize === 'number') this.minPoolSize = c.minPoolSize;
        if (typeof c.maxPoolSize === 'number') this.maxPoolSize = c.maxPoolSize;
        if (typeof c.quarantineTtlSec === 'number') this.quarantineTtlSec = c.quarantineTtlSec;
        if (typeof c.inactiveTtlDays === 'number') this.inactiveTtlDays = c.inactiveTtlDays;
        if (typeof c.autoEvictInactive === 'boolean') this.autoEvictInactive = c.autoEvictInactive;
        if (typeof c.healthSweepIntervalSec === 'number') {
          this.healthSweepIntervalSec = c.healthSweepIntervalSec;
        }
        if (typeof c.tenantRpmLimit === 'number') this.tenantRpmLimit = c.tenantRpmLimit;
        if (typeof c.maxTenants === 'number') this.maxTenants = c.maxTenants;
        if (typeof c.sessionTtlSec === 'number') this.sessionTtlSec = c.sessionTtlSec;
        if (typeof c.telegramBotToken === 'string') this.telegramBotToken = c.telegramBotToken;
        if (typeof c.telegramChatId === 'string') this.telegramChatId = c.telegramChatId;
        if (typeof c.discordWebhookUrl === 'string') this.discordWebhookUrl = c.discordWebhookUrl;
        if (Array.isArray(c.enabledProtocols) && c.enabledProtocols.length > 0) {
          this.enabledProtocols = c.enabledProtocols as ProxyProtocol[];
        }
        if (Array.isArray(c.enabledSources)) {
          this.enabledSources = c.enabledSources.map(String);
        }
        if (typeof c.chargeForTeamMode === 'boolean') {
          this.chargeForTeamMode = c.chargeForTeamMode;
        }
        if (typeof c.teamPriceMonthly === 'number' && c.teamPriceMonthly >= 0.5) {
          this.teamPriceMonthly = c.teamPriceMonthly;
        }
        if (typeof c.teamPriceYearly === 'number' && c.teamPriceYearly >= 1.0) {
          this.teamPriceYearly = c.teamPriceYearly;
        }
        if (typeof c.teamCurrency === 'string' && c.teamCurrency.trim().length === 3) {
          this.teamCurrency = c.teamCurrency.trim().toUpperCase();
        }
        if (typeof c.planGraceDays === 'number') {
          this.planGraceDays = Math.min(30, Math.max(0, Math.round(c.planGraceDays)));
        }
        if (Array.isArray(c.enabledPaymentProviders)) {
          const filtered = c.enabledPaymentProviders.filter((p): p is PaymentProvider =>
            VALID_PROVIDERS.includes(p as PaymentProvider)
          );
          this.enabledPaymentProviders = Array.from(new Set(filtered));
        }
        if (typeof c.adsEnabled === 'boolean') this.adsEnabled = c.adsEnabled;
        if (VALID_ADS_PROVIDERS.includes(c.adsProvider as AdsProvider)) {
          this.adsProvider = c.adsProvider as AdsProvider;
        }
        if (typeof c.adsHideForPaidTenants === 'boolean') {
          this.adsHideForPaidTenants = c.adsHideForPaidTenants;
        }
        if (typeof c.adsenseClient === 'string') {
          this.adsenseClient = sanitizeAdsenseClient(c.adsenseClient);
        }
        if (typeof c.adsenseSlotTop === 'string') {
          this.adsenseSlotTop = sanitizeAdSlot(c.adsenseSlotTop);
        }
        if (typeof c.adsenseSlotBottom === 'string') {
          this.adsenseSlotBottom = sanitizeAdSlot(c.adsenseSlotBottom);
        }
        if (typeof c.customAdBadge === 'string') {
          this.customAdBadge = c.customAdBadge.trim().slice(0, 24) || 'Sponsored';
        }
        if (typeof c.customAdTitle === 'string') {
          this.customAdTitle = c.customAdTitle.trim().slice(0, 90);
        }
        if (typeof c.customAdDescription === 'string') {
          this.customAdDescription = c.customAdDescription.trim().slice(0, 200);
        }
        if (typeof c.customAdCta === 'string') {
          this.customAdCta = c.customAdCta.trim().slice(0, 32) || 'Learn More';
        }
        if (typeof c.customAdUrl === 'string') {
          this.customAdUrl = sanitizeSafeHttpsUrl(c.customAdUrl);
        }
        if (typeof c.customAdImageUrl === 'string') {
          this.customAdImageUrl = sanitizeSafeHttpsUrl(c.customAdImageUrl);
        }
      }
      if (parsed.manualSources) {
        for (const [k, vals] of Object.entries(parsed.manualSources)) {
          this.manualSourceHistory.set(k, new Set(vals));
        }
      }
      if (parsed.metrics) {
        this.totalLeases = parsed.metrics.totalLeases ?? 0;
        this.totalEvictions = parsed.metrics.totalEvictions ?? 0;
        this.totalRelays = parsed.metrics.totalRelays ?? 0;
        this.successfulRelays = parsed.metrics.successfulRelays ?? 0;
      }
      if (Array.isArray(parsed.tenants)) {
        for (const t of parsed.tenants) {
          const normalized: InternalTenant = {
            ...t,
            email: t.email ?? null,
            plan_interval: t.plan_interval ?? 'free',
            amount_paid: typeof t.amount_paid === 'number' ? t.amount_paid : 0,
            currency: t.currency ?? this.teamCurrency,
            payment_provider: t.payment_provider ?? 'free',
            payment_ref: t.payment_ref ?? null,
            plan_expires_at: t.plan_expires_at ?? null,
            grace_until: t.grace_until ?? null,
            last_reinstatement_at: t.last_reinstatement_at ?? null,
            passcode_vault: t.passcode_vault ?? null,
            recovery_token_salt: t.recovery_token_salt ?? null,
            recovery_token_hash: t.recovery_token_hash ?? null,
            api_keys: Array.isArray(t.api_keys) ? t.api_keys : undefined,
          };
          this.ensureTenantApiKeys(normalized);
          this.tenantsById.set(normalized.id, normalized);
          this.registerTenantKeyHashes(normalized);
          this.tenantUserIdToId.set(normalized.user_id, normalized.id);
        }
      }
      if (Array.isArray(parsed.adminApiKeys)) {
        for (const k of parsed.adminApiKeys) {
          if (!k || !k.id || !k.key_hash) continue;
          const cleanKey: InternalApiKey = {
            id: k.id,
            label: k.label || 'Admin Key',
            key_prefix: k.key_prefix || 'ipa_',
            key_hash: k.key_hash,
            created_at: k.created_at || new Date().toISOString(),
            last_used_at: k.last_used_at ?? null,
            revoked_at: k.revoked_at ?? null,
            status: k.status === 'revoked' ? 'revoked' : 'active',
          };
          this.adminApiKeys.set(cleanKey.id, cleanKey);
          if (cleanKey.status === 'active') {
            this.adminKeyHashToId.set(cleanKey.key_hash, cleanKey.id);
          }
        }
      }
      if (Array.isArray(parsed.pendingEmails)) {
        this.pendingEmails = parsed.pendingEmails.slice(0, MAX_PENDING_EMAILS);
      }
      if (Array.isArray(parsed.processedPaymentRefs)) {
        for (const ref of parsed.processedPaymentRefs) {
          this.processedPaymentRefs.add(String(ref));
        }
      }
      if (Array.isArray(parsed.proxies)) {
        for (const item of parsed.proxies) {
          this.proxies.set(item.record.id, {
            ...item.record,
            anonymity: item.record.anonymity ?? 'unknown',
            country: item.record.country ?? null,
            has_auth: Boolean(item.record.has_auth),
          });
          if (item.auth) {
            this.proxyAuth.set(item.record.id, item.auth);
          }
        }
      }
      if (Array.isArray(parsed.quarantine)) {
        const now = Date.now();
        for (const [id, until] of parsed.quarantine) {
          if (until > now) {
            this.quarantine.set(id, until);
          }
        }
      }
    } catch {
      // Corrupt or unreadable state falls back cleanly to defaults
    }
  }

  private buildPersistedState(): PersistedState {
    return {
      config: {
        echoUrl: this.echoUrl,
        echoMode: this.echoMode,
        tenantMode: this.tenantMode,
        poolVisibility: this.poolVisibility,
        exposeSources: this.exposeSources,
        validationTimeoutSec: this.validationTimeoutSec,
        maxConcurrency: this.maxConcurrency,
        minPoolSize: this.minPoolSize,
        maxPoolSize: this.maxPoolSize,
        quarantineTtlSec: this.quarantineTtlSec,
        inactiveTtlDays: this.inactiveTtlDays,
        autoEvictInactive: this.autoEvictInactive,
        healthSweepIntervalSec: this.healthSweepIntervalSec,
        tenantRpmLimit: this.tenantRpmLimit,
        maxTenants: this.maxTenants,
        sessionTtlSec: this.sessionTtlSec,
        telegramBotToken: this.telegramBotToken,
        telegramChatId: this.telegramChatId,
        discordWebhookUrl: this.discordWebhookUrl,
        enabledProtocols: this.enabledProtocols,
        enabledSources: this.enabledSources,
        chargeForTeamMode: this.chargeForTeamMode,
        teamPriceMonthly: this.teamPriceMonthly,
        teamPriceYearly: this.teamPriceYearly,
        teamCurrency: this.teamCurrency,
        planGraceDays: this.planGraceDays,
        enabledPaymentProviders: this.enabledPaymentProviders,
        adsEnabled: this.adsEnabled,
        adsProvider: this.adsProvider,
        adsHideForPaidTenants: this.adsHideForPaidTenants,
        adsenseClient: this.adsenseClient,
        adsenseSlotTop: this.adsenseSlotTop,
        adsenseSlotBottom: this.adsenseSlotBottom,
        customAdBadge: this.customAdBadge,
        customAdTitle: this.customAdTitle,
        customAdDescription: this.customAdDescription,
        customAdCta: this.customAdCta,
        customAdUrl: this.customAdUrl,
        customAdImageUrl: this.customAdImageUrl,
      },
      manualSources: Object.fromEntries(
        Array.from(this.manualSourceHistory.entries()).map(([k, s]) => [k, Array.from(s)])
      ),
      metrics: {
        totalLeases: this.totalLeases,
        totalEvictions: this.totalEvictions,
        totalRelays: this.totalRelays,
        successfulRelays: this.successfulRelays,
      },
      tenants: Array.from(this.tenantsById.values()),
      adminApiKeys: Array.from(this.adminApiKeys.values()),
      pendingEmails: this.pendingEmails.slice(0, MAX_PENDING_EMAILS),
      processedPaymentRefs: Array.from(this.processedPaymentRefs).slice(-2000),
      proxies: Array.from(this.proxies.values()).map((record) => ({
        record,
        auth: this.proxyAuth.get(record.id),
      })),
      quarantine: Array.from(this.quarantine.entries()),
    };
  }

  private persistState(immediate = true) {
    const payload = this.buildPersistedState();
    if (isNeonConfigured()) {
      const now = Date.now();
      if (immediate || now - this.lastNeonSyncTs >= NEON_SYNC_DEBOUNCE_MS) {
        if (this.neonSyncTimer) {
          clearTimeout(this.neonSyncTimer);
          this.neonSyncTimer = null;
        }
        this.lastNeonSyncTs = now;
        void saveStateToNeon(payload);
      } else if (!this.neonSyncTimer) {
        const delay = Math.max(500, NEON_SYNC_DEBOUNCE_MS - (now - this.lastNeonSyncTs));
        this.neonSyncTimer = setTimeout(() => {
          this.neonSyncTimer = null;
          this.lastNeonSyncTs = Date.now();
          void saveStateToNeon(this.buildPersistedState());
        }, delay);
        if (typeof this.neonSyncTimer.unref === 'function') {
          this.neonSyncTimer.unref();
        }
      }
    }
    if (!this.stateFilePath) return;
    try {
      const dir = path.dirname(this.stateFilePath);
      fs.mkdirSync(dir, { recursive: true });
      const tmp = `${this.stateFilePath}.tmp-${process.pid}`;
      fs.writeFileSync(tmp, JSON.stringify(payload), { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmp, this.stateFilePath);
      try {
        fs.chmodSync(this.stateFilePath, 0o600);
      } catch {
        // Ignore on platforms where chmod is unsupported
      }
    } catch {
      // Read-only filesystems safely run in memory
    }
  }

  private recordEvent(kind: AuditEventKind, message: string, detail: string | null = null) {
    const evt: AuditEvent = {
      id: crypto.randomBytes(6).toString('hex'),
      timestamp: new Date().toISOString(),
      kind,
      message,
      detail,
    };
    this.events.unshift(evt);
    if (this.events.length > MAX_AUDIT_EVENTS) {
      this.events.length = MAX_AUDIT_EVENTS;
    }
    if (
      kind !== 'relay' &&
      isNeonConfigured() &&
      process.env.NEXT_PHASE !== 'phase-production-build' &&
      process.env.NODE_ENV !== 'test'
    ) {
      void recordLiveEventToNeon({
        id: evt.id,
        kind: evt.kind,
        message: evt.message,
        detail: evt.detail,
      });
    }
  }

  private purgeExpiredQuarantine() {
    const now = Date.now();
    for (const [id, until] of this.quarantine.entries()) {
      if (until <= now) {
        this.quarantine.delete(id);
      }
    }
  }

  private purgeExpiredStickySessions() {
    const now = Date.now();
    for (const [sid, binding] of this.stickySessions.entries()) {
      if (binding.expiresAt <= now) {
        this.stickySessions.delete(sid);
      }
    }
  }

  private isQuarantined(proxyId: string): boolean {
    const until = this.quarantine.get(proxyId);
    if (until === undefined) return false;
    if (until <= Date.now()) {
      this.quarantine.delete(proxyId);
      return false;
    }
    return true;
  }

  private addQuarantine(proxyId: string): string {
    const untilMs = Date.now() + this.quarantineTtlSec * 1000;
    this.quarantine.delete(proxyId);
    this.quarantine.set(proxyId, untilMs);
    while (this.quarantine.size > MAX_QUARANTINE_ENTRIES) {
      const oldestKey = this.quarantine.keys().next().value;
      if (!oldestKey) break;
      this.quarantine.delete(oldestKey);
    }
    return new Date(untilMs).toISOString();
  }

  private resolveEchoUrl(protocol: ProxyProtocol): string {
    try {
      const parsed = new URL(this.echoUrl);
      if (this.echoMode === 'http') {
        parsed.protocol = 'http:';
      } else if (this.echoMode === 'https') {
        parsed.protocol = 'https:';
      } else {
        parsed.protocol = protocol === 'http' ? 'http:' : 'https:';
      }
      return parsed.toString();
    } catch {
      return protocol === 'http'
        ? 'http://api.ipify.org?format=json'
        : 'https://api.ipify.org?format=json';
    }
  }

  // --- Rate Limiting & Alerts ---

  checkPrincipalRateLimit(principal: AuthPrincipal): { allowed: boolean; retryAfterSec: number } {
    if (principal.role === 'admin' && principal.isMasterAdmin === true) {
      return { allowed: true, retryAfterSec: 0 };
    }
    if (principal.role === 'admin') {
      const appKeyLimit = Math.max(240, this.tenantRpmLimit * 2);
      return this.rateLimiter.check(
        `app_admin:${principal.keyId ?? principal.name}`,
        appKeyLimit
      );
    }
    return this.rateLimiter.check(`tenant:${principal.tenantId ?? principal.name}`, this.tenantRpmLimit);
  }

  checkProbeRateLimit(callerKey: string): { allowed: boolean; retryAfterSec: number } {
    return this.rateLimiter.check(`probe:${callerKey}`, PROBE_PER_MIN_LIMIT);
  }

  checkSelfServiceRateLimit(
    clientIp: string,
    userId?: string
  ): { allowed: boolean; retryAfterSec: number } {
    const cleanIp = clientIp.trim() || 'local';
    const ipCheck = this.rateLimiter.check(`selfsvc_ip:${cleanIp}`, this.selfServiceRpmLimit);
    if (!ipCheck.allowed) {
      return ipCheck;
    }
    if (userId) {
      return this.rateLimiter.check(
        `selfsvc:${cleanIp}:${userId.trim().toLowerCase()}`,
        this.selfServiceRpmLimit
      );
    }
    return { allowed: true, retryAfterSec: 0 };
  }

  private getReplenishCooldownKeys(principal: AuthPrincipal | null, clientIp: string): {
    isAdmin: boolean;
    cooldownSec: number;
    keys: string[];
  } {
    if (principal?.role === 'admin') {
      return {
        isAdmin: true,
        cooldownSec: ADMIN_REPLENISH_COOLDOWN_SEC,
        keys: ['admin'],
      };
    }
    const cleanIp = clientIp.trim() || 'local';
    const keys = [`visitor_ip:${cleanIp}`];
    if (principal?.tenantId) {
      keys.push(`visitor_tenant:${principal.tenantId}`);
    }
    return {
      isAdmin: false,
      cooldownSec: VISITOR_REPLENISH_COOLDOWN_SEC,
      keys,
    };
  }

  private pruneReplenishCooldowns(nowMs: number): void {
    const maxWindowMs = VISITOR_REPLENISH_COOLDOWN_SEC * 1000;
    for (const [k, ts] of this.replenishCooldowns.entries()) {
      if (nowMs - ts >= maxWindowMs) {
        this.replenishCooldowns.delete(k);
      }
    }
    while (this.replenishCooldowns.size > MAX_REPLENISH_COOLDOWN_ENTRIES) {
      const oldestKey = this.replenishCooldowns.keys().next().value;
      if (!oldestKey) break;
      this.replenishCooldowns.delete(oldestKey);
    }
  }

  checkReplenishCooldown(
    principal: AuthPrincipal | null,
    clientIp: string,
    nowMs: number = Date.now()
  ): {
    allowed: boolean;
    inFlight: boolean;
    retryAfterSec: number;
    cooldownSec: number;
    nextAllowedAt: string | null;
    detail?: string;
  } {
    const { isAdmin, cooldownSec, keys } = this.getReplenishCooldownKeys(principal, clientIp);
    this.pruneReplenishCooldowns(nowMs);

    if (this.replenishPromise) {
      return {
        allowed: false,
        inFlight: true,
        retryAfterSec: 15,
        cooldownSec,
        nextAllowedAt: new Date(nowMs + 15_000).toISOString(),
        detail: 'A pool validation pass is already running automatically. Please wait a moment.',
      };
    }

    let maxRemainingSec = 0;
    for (const key of keys) {
      const lastRunMs = this.replenishCooldowns.get(key);
      if (typeof lastRunMs === 'number') {
        const elapsedSec = Math.floor((nowMs - lastRunMs) / 1000);
        const remaining = cooldownSec - elapsedSec;
        if (remaining > maxRemainingSec) {
          maxRemainingSec = remaining;
        }
      }
    }

    if (maxRemainingSec > 0) {
      const nextAllowedAt = new Date(nowMs + maxRemainingSec * 1000).toISOString();
      const waitLabel = formatCooldownDuration(maxRemainingSec);
      const detail = isAdmin
        ? `Admin manual run is limited to once every 5 minutes (pool refreshes automatically). Wait ${waitLabel} before running again.`
        : `The pool refreshes automatically. Manual runs are limited to once every 2 hours for visitors — wait ${waitLabel} before running again.`;
      return {
        allowed: false,
        inFlight: false,
        retryAfterSec: maxRemainingSec,
        cooldownSec,
        nextAllowedAt,
        detail,
      };
    }

    return {
      allowed: true,
      inFlight: false,
      retryAfterSec: 0,
      cooldownSec,
      nextAllowedAt: null,
    };
  }

  recordReplenishCooldown(
    principal: AuthPrincipal | null,
    clientIp: string,
    nowMs: number = Date.now()
  ): { cooldownSec: number; nextAllowedAt: string } {
    const { cooldownSec, keys } = this.getReplenishCooldownKeys(principal, clientIp);
    this.pruneReplenishCooldowns(nowMs);
    for (const key of keys) {
      this.replenishCooldowns.delete(key);
      this.replenishCooldowns.set(key, nowMs);
    }
    return {
      cooldownSec,
      nextAllowedAt: new Date(nowMs + cooldownSec * 1000).toISOString(),
    };
  }

  private alertsEnabled(): boolean {
    const hasTg = Boolean(this.telegramBotToken.trim() && this.telegramChatId.trim());
    const hasDc = Boolean(this.discordWebhookUrl.trim());
    return hasTg || hasDc;
  }

  private async dispatchAlerts(
    title: string,
    message: string,
    level: 'info' | 'warning' | 'critical' = 'warning'
  ): Promise<AlertTestResponse> {
    const errors: string[] = [];
    let sentTelegram = false;
    let sentDiscord = false;

    const tgToken = this.telegramBotToken.trim();
    const rawTgChat = this.telegramChatId.trim();
    const tmeMatch = rawTgChat.match(/^(?:https?:\/\/)?(?:www\.)?t\.me\/([A-Za-z0-9_]{4,})$/i);
    const tgChat = tmeMatch ? `@${tmeMatch[1]}` : rawTgChat;
    const dcUrl = this.discordWebhookUrl.trim();

    const tasks: Array<Promise<void>> = [];

    if (tgToken && tgChat) {
      tasks.push(
        (async () => {
          try {
            const res = await fetch(`https://api.telegram.org/bot${tgToken}/sendMessage`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                chat_id: tgChat,
                text: `IPcraze Alert — ${title}\n\n${message}`,
                disable_web_page_preview: true,
              }),
              signal: AbortSignal.timeout(8000),
            });
            const rawText = await res.text();
            let parsed: { ok?: boolean; description?: string } | null = null;
            try {
              parsed = JSON.parse(rawText) as { ok?: boolean; description?: string };
            } catch {
              parsed = null;
            }
            if (!res.ok || (parsed && parsed.ok === false)) {
              const reason = parsed?.description || rawText.slice(0, 200);
              errors.push(`Telegram HTTP ${res.status}: ${reason}`);
            } else {
              sentTelegram = true;
            }
          } catch (err) {
            errors.push(`Telegram error: ${err instanceof Error ? err.message : 'Request failed'}`);
          }
        })()
      );
    }

    if (dcUrl) {
      const color = level === 'critical' ? 0xef4444 : level === 'warning' ? 0xf05e0c : 0x10b981;
      tasks.push(
        (async () => {
          try {
            const res = await fetch(dcUrl, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                username: 'IPcraze Monitor',
                embeds: [
                  {
                    title: `IPcraze Alert — ${title}`,
                    description: message,
                    color,
                    timestamp: new Date().toISOString(),
                  },
                ],
              }),
              signal: AbortSignal.timeout(8000),
            });
            if (!res.ok) {
              const txt = (await res.text()).slice(0, 200);
              errors.push(`Discord HTTP ${res.status}: ${txt}`);
            } else {
              sentDiscord = true;
            }
          } catch (err) {
            errors.push(`Discord error: ${err instanceof Error ? err.message : 'Request failed'}`);
          }
        })()
      );
    }

    await Promise.all(tasks);
    return { sent_telegram: sentTelegram, sent_discord: sentDiscord, errors };
  }

  async sendTestAlert(): Promise<AlertTestResponse> {
    if (!this.alertsEnabled()) {
      return {
        sent_telegram: false,
        sent_discord: false,
        errors: ['No Telegram bot token/chat ID or Discord webhook URL configured.'],
      };
    }
    const res = await this.dispatchAlerts(
      'Test Notification',
      `Healthy proxies: ${this.proxies.size} | Quarantined: ${this.quarantine.size} | Mode: ${this.tenantMode}`,
      'info'
    );
    if (res.sent_telegram || res.sent_discord) {
      const channels = [
        res.sent_telegram ? 'Telegram' : null,
        res.sent_discord ? 'Discord' : null,
      ]
        .filter(Boolean)
        .join(', ');
      this.recordEvent('alert', `Dispatched test alert (${channels})`);
    }
    return res;
  }

  private maybeTriggerLowPoolAlert(reason: string) {
    if (!this.alertsEnabled() || this.proxies.size > 0) return;
    const now = Date.now();
    if (now - this.lastAlertTs < this.alertCooldownMs) return;
    this.lastAlertTs = now;
    void this.dispatchAlerts(
      'Pool Exhausted (0 Healthy Proxies)',
      `Reason: ${reason}\nHealthy: ${this.proxies.size} / Min: ${this.minPoolSize}\nQuarantined: ${this.quarantine.size}`,
      'critical'
    ).then((res) => {
      if (res.sent_telegram || res.sent_discord) {
        this.recordEvent(
          'alert',
          'Sent low-pool alert',
          `tg=${res.sent_telegram}, dc=${res.sent_discord}`
        );
      }
    });
  }

  // --- Tenant Management ---

  private computeInactiveDays(t: InternalTenant, nowMs = Date.now()): number {
    const refIso = t.last_used_at ?? t.created_at;
    const diffMs = Math.max(0, nowMs - new Date(refIso).getTime());
    return Math.floor(diffMs / 86_400_000);
  }

  private computeBillingState(
    t: InternalTenant,
    nowMs = Date.now()
  ): { billingStatus: BillingStatus; graceDaysRemaining: number | null; shouldPause: boolean } {
    if (t.plan_interval === 'free' || !t.plan_expires_at) {
      return { billingStatus: 'free', graceDaysRemaining: null, shouldPause: false };
    }
    const expiresMs = new Date(t.plan_expires_at).getTime();
    if (!Number.isFinite(expiresMs)) {
      return { billingStatus: 'free', graceDaysRemaining: null, shouldPause: false };
    }
    const graceMs = t.grace_until
      ? new Date(t.grace_until).getTime()
      : expiresMs + this.planGraceDays * 86_400_000;

    if (nowMs <= expiresMs) {
      return { billingStatus: 'active', graceDaysRemaining: null, shouldPause: false };
    }
    if (nowMs <= graceMs) {
      const remaining = Math.max(1, Math.ceil((graceMs - nowMs) / 86_400_000));
      return { billingStatus: 'grace_period', graceDaysRemaining: remaining, shouldPause: false };
    }
    return { billingStatus: 'paused', graceDaysRemaining: 0, shouldPause: true };
  }

  private toPublicApiKey(k: InternalApiKey): ApiKeyRecord {
    return {
      id: k.id,
      label: k.label,
      key_prefix: k.key_prefix,
      created_at: k.created_at,
      last_used_at: k.last_used_at,
      revoked_at: k.revoked_at,
      status: k.status,
    };
  }

  private ensureTenantApiKeys(t: InternalTenant): InternalApiKey[] {
    if (!Array.isArray(t.api_keys) || t.api_keys.length === 0) {
      t.api_keys = t.key_hash
        ? [
            {
              id: `key_${crypto.createHash('sha256').update(t.key_hash).digest('hex').slice(0, 8)}`,
              label: 'Primary Key',
              key_prefix: t.key_prefix,
              key_hash: t.key_hash,
              created_at: t.created_at,
              last_used_at: t.last_used_at,
              revoked_at: null,
              status: 'active',
            },
          ]
        : [];
    }
    return t.api_keys;
  }

  private registerTenantKeyHashes(t: InternalTenant) {
    const keys = this.ensureTenantApiKeys(t);
    for (const k of keys) {
      if (k.status === 'active' && k.key_hash) {
        this.tenantHashToId.set(k.key_hash, t.id);
      }
    }
  }

  private unregisterTenantKeyHashes(t: InternalTenant) {
    const keys = this.ensureTenantApiKeys(t);
    for (const k of keys) {
      if (k.key_hash) this.tenantHashToId.delete(k.key_hash);
    }
    if (t.key_hash) this.tenantHashToId.delete(t.key_hash);
  }

  private syncTenantPrimaryKey(t: InternalTenant) {
    const keys = this.ensureTenantApiKeys(t);
    const active = keys.find((k) => k.status === 'active');
    if (active) {
      t.key_hash = active.key_hash;
      t.key_prefix = active.key_prefix;
    }
  }

  private toPublicTenant(t: InternalTenant, nowMs = Date.now()): TenantRecord {
    const inactiveDays = this.computeInactiveDays(t, nowMs);
    const { billingStatus, graceDaysRemaining, shouldPause } = this.computeBillingState(t, nowMs);
    const effectiveStatus: TenantRecord['status'] =
      t.status === 'evicted' ? 'evicted' : shouldPause ? 'paused' : t.status;
    const keys = this.ensureTenantApiKeys(t);
    const activeCount = keys.filter((k) => k.status === 'active').length;
    return {
      id: t.id,
      user_id: t.user_id,
      name: t.name,
      email: t.email,
      key_prefix: t.key_prefix,
      active_key_count: activeCount,
      api_keys: keys.map((k) => this.toPublicApiKey(k)),
      status: effectiveStatus,
      billing_status: billingStatus,
      plan_interval: t.plan_interval,
      amount_paid: t.amount_paid,
      currency: t.currency,
      payment_provider: t.payment_provider,
      payment_ref: t.payment_ref,
      plan_expires_at: t.plan_expires_at,
      grace_until: t.grace_until,
      grace_days_remaining: graceDaysRemaining,
      created_at: t.created_at,
      last_used_at: t.last_used_at,
      evicted_at: t.evicted_at,
      evict_reason: t.evict_reason,
      last_reinstatement_at: t.last_reinstatement_at,
      lease_count: t.lease_count,
      relay_count: t.relay_count,
      success_count: t.success_count,
      inactive_days: inactiveDays,
      stale_for_eviction:
        effectiveStatus === 'active' &&
        inactiveDays >= this.inactiveTtlDays &&
        t.success_count === 0,
    };
  }

  private buildCsvRecords(nowMs = Date.now()): CsvLedgerRecord[] {
    return Array.from(this.tenantsById.values())
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((t) => {
        const { billingStatus } = this.computeBillingState(t, nowMs);
        return {
          user_id: t.user_id,
          email: t.email ?? '',
          display_name: t.name,
          key_prefix: t.key_prefix,
          plan_interval: t.plan_interval,
          billing_status: billingStatus,
          amount_paid: t.amount_paid ? t.amount_paid.toFixed(2) : '0.00',
          currency: t.currency || this.teamCurrency,
          payment_provider: t.payment_provider,
          payment_ref: t.payment_ref ?? '',
          recovery_token_salt: t.recovery_token_salt ?? '',
          recovery_token_hash: t.recovery_token_hash ?? '',
          passcode_vault: t.passcode_vault ?? '',
          created_at: t.created_at,
          plan_expires_at: t.plan_expires_at ?? '',
          grace_until: t.grace_until ?? '',
          last_reinstatement_at: t.last_reinstatement_at ?? '',
          key_hash: t.key_hash,
          status: t.status,
        };
      });
  }

  private syncCsvLedger() {
    const records = this.buildCsvRecords();
    writeCsvLedgerFile(records);
  }

  restoreTenantsFromCsv(csvText: string): {
    restored: number;
    skipped: number;
    total_rows: number;
    keys_preserved: number;
  } {
    const parsed = parseCsvLedger(csvText, this.maxTenants);
    let restored = 0;
    let skipped = 0;
    let keysPreserved = 0;
    const sha256Pattern = /^[a-f0-9]{64}$/i;

    for (const rec of parsed) {
      if (this.tenantsById.size >= this.maxTenants) {
        skipped += 1;
        continue;
      }
      const userId = rec.user_id.trim().toLowerCase();
      if (!USER_ID_PATTERN.test(userId)) {
        skipped += 1;
        continue;
      }
      if (this.tenantUserIdToId.has(userId)) {
        skipped += 1;
        continue;
      }

      const hasValidKeyHash = sha256Pattern.test(rec.key_hash);
      const keyHash = hasValidKeyHash
        ? rec.key_hash.toLowerCase()
        : sha256Hex(`restored_placeholder_${crypto.randomBytes(20).toString('hex')}`);
      if (hasValidKeyHash) {
        keysPreserved += 1;
      }

      let passcodeSalt: string | null = null;
      let passcodeHash: string | null = null;
      if (rec.passcode_vault) {
        const plainPasscode = decryptPasscodeVault(rec.passcode_vault);
        if (plainPasscode) {
          passcodeSalt = crypto.randomBytes(12).toString('hex');
          passcodeHash = hashPasscodeScrypt(plainPasscode, passcodeSalt);
        }
      }

      const rawProvider = rec.payment_provider.toLowerCase();
      const paymentProvider: InternalTenant['payment_provider'] =
        rawProvider === 'stripe' ||
        rawProvider === 'paypal' ||
        rawProvider === 'flutterwave' ||
        rawProvider === 'admin'
          ? rawProvider
          : 'free';

      const status: InternalTenant['status'] =
        rec.status === 'evicted' || rec.status === 'paused' || rec.status === 'active'
          ? rec.status
          : rec.billing_status === 'paused'
            ? 'paused'
            : 'active';

      const amountNum = Number(rec.amount_paid);
      const id = `ten_${crypto.randomBytes(6).toString('hex')}`;
      const createdAt = Number.isNaN(Date.parse(rec.created_at))
        ? new Date().toISOString()
        : rec.created_at;
      const planExpiresAt =
        rec.plan_expires_at && !Number.isNaN(Date.parse(rec.plan_expires_at))
          ? rec.plan_expires_at
          : null;
      const graceUntil =
        rec.grace_until && !Number.isNaN(Date.parse(rec.grace_until)) ? rec.grace_until : null;
      const lastReinstatementAt =
        rec.last_reinstatement_at && !Number.isNaN(Date.parse(rec.last_reinstatement_at))
          ? rec.last_reinstatement_at
          : null;

      const tenant: InternalTenant = {
        id,
        user_id: userId,
        name: rec.display_name.slice(0, 64) || userId,
        email: rec.email && EMAIL_PATTERN.test(rec.email) ? rec.email.toLowerCase() : null,
        key_prefix: rec.key_prefix.slice(0, 32) || 'ipc_restored',
        status,
        plan_interval: rec.plan_interval,
        amount_paid: Number.isFinite(amountNum) && amountNum >= 0 ? Number(amountNum.toFixed(2)) : 0,
        currency: rec.currency || this.teamCurrency,
        payment_provider: paymentProvider,
        payment_ref: rec.payment_ref || null,
        plan_expires_at: planExpiresAt,
        grace_until: graceUntil,
        created_at: createdAt,
        last_used_at: null,
        evicted_at: status === 'evicted' ? new Date().toISOString() : null,
        evict_reason: status === 'evicted' ? 'restored_evicted_from_csv' : null,
        last_reinstatement_at: lastReinstatementAt,
        lease_count: 0,
        relay_count: 0,
        success_count: 0,
        key_hash: keyHash,
        passcode_salt: passcodeSalt,
        passcode_hash: passcodeHash,
        passcode_vault: rec.passcode_vault || null,
        recovery_token_salt: rec.recovery_token_salt || null,
        recovery_token_hash: rec.recovery_token_hash || null,
      };

      this.tenantsById.set(tenant.id, tenant);
      this.tenantHashToId.set(tenant.key_hash, tenant.id);
      this.tenantUserIdToId.set(tenant.user_id, tenant.id);
      if (tenant.payment_ref) {
        this.processedPaymentRefs.add(tenant.payment_ref);
      }
      restored += 1;
    }

    if (restored > 0) {
      this.persistState();
      this.syncCsvLedger();
    }

    return {
      restored,
      skipped,
      total_rows: parsed.length,
      keys_preserved: keysPreserved,
    };
  }

  private queueAdminEmail(input: {
    kind: PendingEmailItem['kind'];
    userId: string;
    toEmail: string;
    subject: string;
    bodyText: string;
  }) {
    const item: PendingEmailItem = {
      id: `eml_${crypto.randomBytes(6).toString('hex')}`,
      kind: input.kind,
      user_id: input.userId,
      to_email: input.toEmail,
      subject: input.subject,
      body_text: input.bodyText,
      created_at: new Date().toISOString(),
      sent_at: null,
      status: 'pending',
    };
    this.pendingEmails.unshift(item);
    if (this.pendingEmails.length > MAX_PENDING_EMAILS) {
      this.pendingEmails.length = MAX_PENDING_EMAILS;
    }
    this.persistState();
    return item;
  }

  listPendingEmails(): PendingEmailItem[] {
    return [...this.pendingEmails];
  }

  getPendingEmailById(id: string): PendingEmailItem | null {
    return this.pendingEmails.find((e) => e.id === id) ?? null;
  }

  markEmailSent(id: string, providerLabel = 'manual'): PendingEmailItem | null {
    const found = this.pendingEmails.find((e) => e.id === id);
    if (!found) return null;
    found.status = 'sent';
    found.sent_at = new Date().toISOString();
    this.persistState();
    this.recordEvent('workspace', `Sent ${found.kind} email (${providerLabel})`, found.user_id);
    return found;
  }

  async dispatchPendingEmail(id: string): Promise<EmailDeliveryResult> {
    const found = this.pendingEmails.find((e) => e.id === id);
    if (!found) {
      return { sent: false, provider: null, id: null, error: 'Queued email not found.' };
    }
    const result = await sendTransactionalEmail({
      to: found.to_email,
      subject: found.subject,
      text: found.body_text,
      kind: found.kind,
      userId: found.user_id,
    });
    if (result.sent) {
      this.markEmailSent(found.id, result.provider || 'email');
    }
    return result;
  }

  async dispatchLatestEmailForUser(userId: string): Promise<EmailDeliveryResult> {
    const found = this.pendingEmails.find((e) => e.user_id === userId && e.status === 'pending');
    if (!found) {
      return { sent: false, provider: null, id: null, error: null };
    }
    return this.dispatchPendingEmail(found.id);
  }

  private generateFreshUserId(): string {
    for (let i = 0; i < 20; i += 1) {
      const candidate = `usr_${crypto.randomBytes(4).toString('hex')}`;
      if (!this.tenantUserIdToId.has(candidate)) {
        return candidate;
      }
    }
    return `usr_${crypto.randomBytes(6).toString('hex')}`;
  }

  private renameTenantUserId(
    tenant: InternalTenant,
    requestedNewUserId?: string
  ): { previousUserId: string; newUserId: string } {
    const previousUserId = tenant.user_id;
    let nextUserId: string;
    if (requestedNewUserId && requestedNewUserId.trim()) {
      const normalized = this.normalizeUserId(requestedNewUserId);
      if (!normalized) {
        throw new Error(
          'New User ID must be 2-48 lowercase characters (letters, numbers, ., _, -).'
        );
      }
      const existingOwner = this.tenantUserIdToId.get(normalized);
      if (existingOwner && existingOwner !== tenant.id) {
        throw new Error(`User ID "${normalized}" is already taken. Pick another or leave blank to auto-generate.`);
      }
      nextUserId = normalized;
    } else {
      nextUserId = this.generateFreshUserId();
    }

    if (nextUserId !== previousUserId) {
      this.tenantUserIdToId.delete(previousUserId);
      tenant.user_id = nextUserId;
      this.tenantUserIdToId.set(nextUserId, tenant.id);
      for (const grant of this.reinstatementGrants.values()) {
        if (grant.userId === previousUserId) {
          grant.userId = nextUserId;
        }
      }
    }
    return { previousUserId, newUserId: nextUserId };
  }

  private createReinstatementGrant(
    tenant: InternalTenant,
    appOrigin: string
  ): {
    signedToken: string;
    resetCode: string;
    expiresAtIso: string;
    reinstatementLink: string;
  } {
    const nowMs = Date.now();
    for (const [tid, g] of this.reinstatementGrants.entries()) {
      if (g.expiresAtMs <= nowMs || g.used) {
        this.reinstatementGrants.delete(tid);
      }
    }

    const tokenId = crypto.randomBytes(12).toString('hex');
    const expiresAtMs = nowMs + 15 * 60 * 1000;
    const expiresAtIso = new Date(expiresAtMs).toISOString();
    const payloadStr = Buffer.from(
      JSON.stringify({ tid: tokenId, uid: tenant.user_id, exp: expiresAtMs }),
      'utf8'
    ).toString('base64url');
    const sig = crypto
      .createHmac('sha256', getReinstatementSigningKey())
      .update(payloadStr, 'utf8')
      .digest('base64url');
    const signedToken = `${payloadStr}.${sig}`;

    const resetCode = crypto.randomBytes(3).toString('hex').toUpperCase();
    const resetCodeHash = sha256Hex(`${tokenId}:${resetCode}`);

    this.reinstatementGrants.set(tokenId, {
      tokenId,
      signedToken,
      userId: tenant.user_id,
      resetCodeHash,
      expiresAtMs,
      used: false,
    });

    const safeOrigin = appOrigin.replace(/\/+$/, '');
    const reinstatementLink = `${safeOrigin}/?reinstate=${encodeURIComponent(signedToken)}`;
    return { signedToken, resetCode, expiresAtIso, reinstatementLink };
  }

  recordWorkspaceEvent(message: string, detail: string | null = null) {
    this.recordEvent('workspace', message, detail);
  }

  getCsvLedgerSnapshot(query = ''): { rows: CsvLedgerRow[]; total: number; csv_text: string } {
    const allRecords = this.buildCsvRecords();
    const csvText = renderCsvLedger(allRecords);
    const q = query.trim().toLowerCase();
    const filtered = q
      ? allRecords.filter(
          (r) =>
            r.user_id.toLowerCase().includes(q) ||
            r.email.toLowerCase().includes(q) ||
            r.display_name.toLowerCase().includes(q) ||
            r.payment_ref.toLowerCase().includes(q) ||
            r.key_prefix.toLowerCase().includes(q)
        )
      : allRecords;
    return {
      rows: filtered.map(toPublicCsvRow),
      total: allRecords.length,
      csv_text: csvText,
    };
  }

  purgeInactiveTenants(force = false): TenantPruneResponse {
    const nowMs = Date.now();
    const evictedUserIds: string[] = [];
    let pausedAny = false;

    for (const tenant of this.tenantsById.values()) {
      if (tenant.status === 'evicted') continue;
      const { shouldPause } = this.computeBillingState(tenant, nowMs);
      if (shouldPause && tenant.status !== 'paused') {
        tenant.status = 'paused';
        pausedAny = true;
      }
      if (!this.autoEvictInactive && !force) continue;
      if (tenant.status !== 'active') continue;
      const inactiveDays = this.computeInactiveDays(tenant, nowMs);
      if (inactiveDays >= this.inactiveTtlDays && (tenant.success_count === 0 || force)) {
        tenant.status = 'evicted';
        tenant.evicted_at = new Date(nowMs).toISOString();
        tenant.evict_reason = `inactive_${this.inactiveTtlDays}d_no_response`;
        evictedUserIds.push(tenant.user_id);
      }
    }

    if (evictedUserIds.length > 0 || pausedAny) {
      this.persistState();
      this.syncCsvLedger();
      if (evictedUserIds.length > 0) {
        this.recordEvent(
          'tenant',
          `Pruned ${evictedUserIds.length} inactive tenant key(s)`,
          `>${this.inactiveTtlDays}d idle`
        );
      }
    }

    return {
      evicted_count: evictedUserIds.length,
      evicted_user_ids: evictedUserIds,
      inactive_ttl_days: this.inactiveTtlDays,
    };
  }

  authenticateToken(token: string, requireAdmin = false): AuthPrincipal | null {
    if (!token) return null;
    if (timingSafeEqualStr(token, getAdminKey())) {
      return { role: 'admin', tenantId: null, name: 'admin', isMasterAdmin: true };
    }
    const adminLogin = getAdminLogin();
    if (adminLogin && timingSafeEqualStr(token, adminLogin)) {
      return { role: 'admin', tenantId: null, name: 'admin', isMasterAdmin: true };
    }

    const tokenHash = sha256Hex(token);

    // Unlimited revocable Admin App Keys work in both Personal and Team modes for API calls
    const adminKeyId = this.adminKeyHashToId.get(tokenHash);
    if (adminKeyId) {
      const adminKey = this.adminApiKeys.get(adminKeyId);
      if (adminKey && adminKey.status === 'active') {
        if (requireAdmin) {
          // Reserve destructive/master admin routes for PROXY_POOL_API_KEY / ADMIN_LOGIN
          return null;
        }
        adminKey.last_used_at = new Date().toISOString();
        this.persistState(false);
        return {
          role: 'admin',
          tenantId: null,
          name: `admin:${adminKey.label}`,
          keyId: adminKey.id,
          isMasterAdmin: false,
        };
      }
    }

    if (requireAdmin || this.tenantMode !== 'team') {
      return null;
    }
    this.purgeInactiveTenants(false);
    const tenantId = this.tenantHashToId.get(tokenHash);
    if (!tenantId) return null;
    const tenant = this.tenantsById.get(tenantId);
    if (!tenant || tenant.status === 'evicted') return null;

    const tenantKeys = this.ensureTenantApiKeys(tenant);
    const matchedKey = tenantKeys.find((k) => k.key_hash === tokenHash && k.status === 'active');
    if (!matchedKey) {
      this.tenantHashToId.delete(tokenHash);
      return null;
    }

    // Enforce 3-day grace period expiration pause for paid Team Mode subscriptions
    const { shouldPause } = this.computeBillingState(tenant);
    if (shouldPause || tenant.status === 'paused') {
      if (tenant.status !== 'paused') {
        tenant.status = 'paused';
        this.persistState();
        this.syncCsvLedger();
      }
      return null;
    }

    const nowIso = new Date().toISOString();
    matchedKey.last_used_at = nowIso;
    tenant.last_used_at = nowIso;
    this.persistState(false);
    return { role: 'tenant', tenantId: tenant.id, name: tenant.name, keyId: matchedKey.id };
  }

  listApiKeys(principal: AuthPrincipal, targetTenantId?: string): ApiKeyListResponse {
    if (principal.role === 'admin' && !targetTenantId) {
      if (principal.isMasterAdmin === false) {
        // Scoped admin app keys can see their own key info but master key manages all
        const own = principal.keyId ? this.adminApiKeys.get(principal.keyId) : undefined;
        const list = own ? [this.toPublicApiKey(own)] : [];
        return {
          role: 'admin',
          owner_label: principal.name,
          max_active_keys: null,
          active_count: list.filter((k) => k.status === 'active').length,
          keys: list,
        };
      }
      const allKeys = Array.from(this.adminApiKeys.values())
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .map((k) => this.toPublicApiKey(k));
      return {
        role: 'admin',
        owner_label: 'Admin (Unlimited)',
        max_active_keys: null,
        active_count: allKeys.filter((k) => k.status === 'active').length,
        keys: allKeys,
      };
    }

    const tenantId =
      principal.role === 'admin' && principal.isMasterAdmin && targetTenantId
        ? targetTenantId
        : principal.tenantId;
    if (!tenantId) {
      throw new Error('Account not found');
    }
    const tenant = this.tenantsById.get(tenantId);
    if (!tenant) {
      throw new Error('Tenant not found');
    }
    const keys = this.ensureTenantApiKeys(tenant)
      .slice()
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((k) => this.toPublicApiKey(k));
    return {
      role: principal.role,
      owner_label: tenant.user_id,
      max_active_keys: principal.role === 'admin' ? null : MAX_USER_API_KEYS,
      active_count: keys.filter((k) => k.status === 'active').length,
      keys,
    };
  }

  createApiKey(
    principal: AuthPrincipal,
    rawLabel: string,
    targetTenantId?: string
  ): ApiKeyCreateResponse {
    const label = (rawLabel || '').trim().slice(0, 48) || 'App Key';
    const nowIso = new Date().toISOString();

    // Admin creating an unlimited revocable Admin App Key
    if (principal.role === 'admin' && !targetTenantId) {
      if (principal.isMasterAdmin === false) {
        throw new Error('Use your master admin key or ADMIN_LOGIN to mint additional Admin App Keys.');
      }
      const rawSecret = `ipa_${crypto.randomBytes(20).toString('hex')}`;
      const keyHash = sha256Hex(rawSecret);
      const entry: InternalApiKey = {
        id: `key_${crypto.randomBytes(6).toString('hex')}`,
        label,
        key_prefix: rawSecret.slice(0, 12),
        key_hash: keyHash,
        created_at: nowIso,
        last_used_at: null,
        revoked_at: null,
        status: 'active',
      };
      this.adminApiKeys.set(entry.id, entry);
      this.adminKeyHashToId.set(keyHash, entry.id);
      this.persistState();
      this.recordEvent('tenant', `Admin created revocable app key "${label}"`, entry.key_prefix);
      const activeCount = Array.from(this.adminApiKeys.values()).filter(
        (k) => k.status === 'active'
      ).length;
      return {
        key: this.toPublicApiKey(entry),
        api_key: rawSecret,
        active_count: activeCount,
        max_active_keys: null,
      };
    }

    const isMasterAdmin = principal.role === 'admin' && principal.isMasterAdmin !== false;
    const tenantId = isMasterAdmin && targetTenantId ? targetTenantId : principal.tenantId;
    if (!tenantId) {
      throw new Error('Tenant account required');
    }
    const tenant = this.tenantsById.get(tenantId);
    if (!tenant || tenant.status === 'evicted') {
      throw new Error('Tenant account is inactive or evicted');
    }
    if (!isMasterAdmin) {
      const { shouldPause } = this.computeBillingState(tenant);
      if (shouldPause || tenant.status === 'paused') {
        throw new Error('Account subscription is paused; renew before creating new API keys.');
      }
    }

    const keys = this.ensureTenantApiKeys(tenant);
    const activeCount = keys.filter((k) => k.status === 'active').length;
    if (!isMasterAdmin && activeCount >= MAX_USER_API_KEYS) {
      throw new Error(
        `Maximum of ${MAX_USER_API_KEYS} active API keys reached for your account. Revoke an unused key before creating another.`
      );
    }

    const rawSecret = `ipc_${crypto.randomBytes(20).toString('hex')}`;
    const keyHash = sha256Hex(rawSecret);
    const entry: InternalApiKey = {
      id: `key_${crypto.randomBytes(6).toString('hex')}`,
      label,
      key_prefix: rawSecret.slice(0, 12),
      key_hash: keyHash,
      created_at: nowIso,
      last_used_at: null,
      revoked_at: null,
      status: 'active',
    };
    keys.push(entry);
    this.tenantHashToId.set(keyHash, tenant.id);
    this.syncTenantPrimaryKey(tenant);
    this.persistState();
    this.syncCsvLedger();
    this.recordEvent(
      'tenant',
      `${isMasterAdmin ? 'Admin' : `User ${tenant.user_id}`} created API key "${label}"`,
      entry.key_prefix
    );

    return {
      key: this.toPublicApiKey(entry),
      api_key: rawSecret,
      active_count: activeCount + 1,
      max_active_keys: isMasterAdmin ? null : MAX_USER_API_KEYS,
    };
  }

  revokeApiKey(
    principal: AuthPrincipal,
    keyId: string,
    targetTenantId?: string
  ): ApiKeyListResponse {
    const cleanId = (keyId || '').trim();
    if (!cleanId) {
      throw new Error('Key ID is required');
    }
    const nowIso = new Date().toISOString();

    if (principal.role === 'admin' && !targetTenantId) {
      if (principal.isMasterAdmin === false) {
        throw new Error('Use your master admin key or ADMIN_LOGIN to revoke Admin App Keys.');
      }
      const existing = this.adminApiKeys.get(cleanId);
      if (!existing) {
        throw new Error('API key not found');
      }
      if (existing.status !== 'revoked') {
        existing.status = 'revoked';
        existing.revoked_at = nowIso;
        this.adminKeyHashToId.delete(existing.key_hash);
        this.persistState();
        this.recordEvent('tenant', `Admin revoked app key "${existing.label}"`, existing.key_prefix);
      }
      return this.listApiKeys(principal);
    }

    const isMasterAdmin = principal.role === 'admin' && principal.isMasterAdmin !== false;
    const tenantId = isMasterAdmin && targetTenantId ? targetTenantId : principal.tenantId;
    if (!tenantId) {
      throw new Error('Tenant account required');
    }
    const tenant = this.tenantsById.get(tenantId);
    if (!tenant) {
      throw new Error('Tenant not found');
    }

    const keys = this.ensureTenantApiKeys(tenant);
    const target = keys.find((k) => k.id === cleanId);
    if (!target) {
      throw new Error('API key not found on this account');
    }
    if (target.status !== 'revoked') {
      target.status = 'revoked';
      target.revoked_at = nowIso;
      this.tenantHashToId.delete(target.key_hash);
      this.syncTenantPrimaryKey(tenant);
      this.persistState();
      this.syncCsvLedger();
      this.recordEvent(
        'tenant',
        `${isMasterAdmin ? 'Admin' : `User ${tenant.user_id}`} revoked API key "${target.label}"`,
        target.key_prefix
      );
    }
    return this.listApiKeys(principal, targetTenantId);
  }

  listTenants(): TenantRecord[] {
    this.purgeInactiveTenants(false);
    const nowMs = Date.now();
    return Array.from(this.tenantsById.values())
      .map((t) => this.toPublicTenant(t, nowMs))
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  private normalizeUserId(raw: string): string {
    return raw.trim().toLowerCase().replace(/\s+/g, '-');
  }

  private mintRecoveryToken(): { raw: string; salt: string; hash: string } {
    const raw = `ipr_${crypto.randomBytes(16).toString('hex')}`;
    const salt = crypto.randomBytes(12).toString('hex');
    const hash = sha256Hex(`${salt}:${raw}`);
    return { raw, salt, hash };
  }

  issueTenantKey(name: string, rawUserId?: string, email?: string): TenantCreateResponse {
    const cleanName = name.trim();
    if (!cleanName) {
      throw new Error('Tenant name cannot be empty');
    }
    if (this.tenantsById.size >= this.maxTenants) {
      throw new Error(`Tenant limit reached (${this.maxTenants})`);
    }
    let userId = this.normalizeUserId(rawUserId || cleanName);
    userId = userId.replace(/[^a-z0-9._-]/g, '');
    if (userId.length < 2) {
      userId = `user_${crypto.randomBytes(3).toString('hex')}`;
    }
    if (this.tenantUserIdToId.has(userId)) {
      userId = `${userId.slice(0, 40)}_${crypto.randomBytes(2).toString('hex')}`;
    }

    const rawSecret = `ipc_${crypto.randomBytes(20).toString('hex')}`;
    const keyHash = sha256Hex(rawSecret);
    const tenantId = `ten_${crypto.randomBytes(6).toString('hex')}`;
    const recovery = this.mintRecoveryToken();
    const cleanEmail = email && EMAIL_PATTERN.test(email.trim()) ? email.trim().toLowerCase() : null;

    const record: InternalTenant = {
      id: tenantId,
      user_id: userId,
      name: cleanName,
      email: cleanEmail,
      key_prefix: rawSecret.slice(0, 12),
      status: 'active',
      plan_interval: 'free',
      amount_paid: 0,
      currency: this.teamCurrency,
      payment_provider: 'admin',
      payment_ref: null,
      plan_expires_at: null,
      grace_until: null,
      created_at: new Date().toISOString(),
      last_used_at: null,
      evicted_at: null,
      evict_reason: null,
      last_reinstatement_at: null,
      lease_count: 0,
      relay_count: 0,
      success_count: 0,
      key_hash: keyHash,
      passcode_salt: null,
      passcode_hash: null,
      passcode_vault: null,
      recovery_token_salt: recovery.salt,
      recovery_token_hash: recovery.hash,
    };
    this.tenantsById.set(tenantId, record);
    this.tenantHashToId.set(keyHash, tenantId);
    this.tenantUserIdToId.set(userId, tenantId);
    this.persistState();
    this.syncCsvLedger();
    this.recordEvent('tenant', `Admin issued key for ${userId}`, record.key_prefix);

    return {
      tenant: this.toPublicTenant(record),
      api_key: rawSecret,
      recovery_token: recovery.raw,
      action: 'created',
    };
  }

  selfServiceTenantKey(
    rawUserId: string,
    passcode: string,
    optionalName?: string,
    optionalEmail?: string
  ): TenantCreateResponse {
    if (this.tenantMode !== 'team') {
      throw new Error('Host is currently in Personal mode. Switch to Team Mode to mint user keys.');
    }
    this.purgeInactiveTenants(false);

    const userId = this.normalizeUserId(rawUserId);
    if (!USER_ID_PATTERN.test(userId)) {
      throw new Error(
        'User ID must be 2-48 characters using letters, numbers, dots, underscores, or hyphens.'
      );
    }
    if (!passcode || passcode.length < 4) {
      throw new Error('Passcode must be at least 4 characters to lock this User ID to your key.');
    }

    const cleanEmail =
      optionalEmail && optionalEmail.trim()
        ? optionalEmail.trim().toLowerCase()
        : null;
    if (cleanEmail && !EMAIL_PATTERN.test(cleanEmail)) {
      throw new Error('Please provide a valid email address for your recovery token.');
    }

    const existingId = this.tenantUserIdToId.get(userId);
    if (existingId) {
      const existing = this.tenantsById.get(existingId);
      if (!existing) {
        this.tenantUserIdToId.delete(userId);
      } else {
        if (!existing.passcode_hash || !existing.passcode_salt) {
          throw new Error(
            'This User ID is managed by the admin. Pick a new User ID to mint a self-service key.'
          );
        }
        const { matched, needsUpgrade } = verifyPasscode(
          passcode,
          existing.passcode_salt,
          existing.passcode_hash
        );
        if (!matched) {
          throw new Error(
            'Passcode did not match this User ID. Use Forgot Passcode below if you lost it.'
          );
        }
        if (existing.status === 'evicted') {
          throw new Error(
            `This User ID was evicted (${existing.evict_reason ?? 'admin action'}). Contact admin.`
          );
        }
        const { shouldPause } = this.computeBillingState(existing);
        if (this.chargeForTeamMode && (shouldPause || existing.status === 'paused')) {
          throw new Error(
            'Your Team Mode plan and 3-day renewal grace period have expired. Renew your plan via checkout to reactivate this key.'
          );
        }
        if (needsUpgrade) {
          existing.passcode_hash = hashPasscodeScrypt(passcode, existing.passcode_salt);
        }
        if (!existing.passcode_vault) {
          existing.passcode_vault = encryptPasscodeVault(passcode);
        }
        if (cleanEmail) {
          existing.email = cleanEmail;
        }

        let newRecoveryToken: string | undefined;
        if (!existing.recovery_token_hash || !existing.recovery_token_salt) {
          const rec = this.mintRecoveryToken();
          existing.recovery_token_salt = rec.salt;
          existing.recovery_token_hash = rec.hash;
          newRecoveryToken = rec.raw;
        }

        const keys = this.ensureTenantApiKeys(existing);
        const primaryKey = keys.find((k) => k.status === 'active');
        if (primaryKey) {
          this.tenantHashToId.delete(primaryKey.key_hash);
          primaryKey.status = 'revoked';
          primaryKey.revoked_at = new Date().toISOString();
        } else {
          this.tenantHashToId.delete(existing.key_hash);
        }
        const newSecret = `ipc_${crypto.randomBytes(20).toString('hex')}`;
        const newHash = sha256Hex(newSecret);
        const nowIso = new Date().toISOString();
        keys.push({
          id: `key_${crypto.randomBytes(6).toString('hex')}`,
          label: primaryKey ? primaryKey.label : 'Primary Key',
          key_prefix: newSecret.slice(0, 12),
          key_hash: newHash,
          created_at: nowIso,
          last_used_at: null,
          revoked_at: null,
          status: 'active',
        });
        existing.key_hash = newHash;
        existing.key_prefix = newSecret.slice(0, 12);
        if (optionalName && optionalName.trim()) {
          existing.name = optionalName.trim().slice(0, 64);
        }
        this.tenantHashToId.set(newHash, existing.id);
        this.persistState();
        this.syncCsvLedger();
        this.recordEvent('tenant', `User ${userId} rotated self-service key`, existing.key_prefix);
        return {
          tenant: this.toPublicTenant(existing),
          api_key: newSecret,
          recovery_token: newRecoveryToken,
          action: 'rotated',
        };
      }
    }

    // Paid Team Mode gate: new user keys require verified checkout
    if (this.chargeForTeamMode) {
      throw new Error(
        `Paid Team Mode is active (${this.teamCurrency} ${this.teamPriceMonthly.toFixed(2)}/mo or ${this.teamCurrency} ${this.teamPriceYearly.toFixed(2)}/yr). Complete checkout to mint a new key, or self-host IPcraze free via GitHub / pip install ipcraze.`
      );
    }

    if (this.tenantsById.size >= this.maxTenants) {
      throw new Error(`Host tenant limit reached (${this.maxTenants}). Contact admin.`);
    }

    const salt = crypto.randomBytes(16).toString('hex');
    const passcodeHash = hashPasscodeScrypt(passcode, salt);
    const passcodeVault = encryptPasscodeVault(passcode);
    const recovery = this.mintRecoveryToken();
    const rawSecret = `ipc_${crypto.randomBytes(20).toString('hex')}`;
    const keyHash = sha256Hex(rawSecret);
    const tenantId = `ten_${crypto.randomBytes(6).toString('hex')}`;
    const displayName = (optionalName && optionalName.trim()) || userId;

    const record: InternalTenant = {
      id: tenantId,
      user_id: userId,
      name: displayName.slice(0, 64),
      email: cleanEmail,
      key_prefix: rawSecret.slice(0, 12),
      status: 'active',
      plan_interval: 'free',
      amount_paid: 0,
      currency: this.teamCurrency,
      payment_provider: 'free',
      payment_ref: null,
      plan_expires_at: null,
      grace_until: null,
      created_at: new Date().toISOString(),
      last_used_at: null,
      evicted_at: null,
      evict_reason: null,
      last_reinstatement_at: null,
      lease_count: 0,
      relay_count: 0,
      success_count: 0,
      key_hash: keyHash,
      passcode_salt: salt,
      passcode_hash: passcodeHash,
      passcode_vault: passcodeVault,
      recovery_token_salt: recovery.salt,
      recovery_token_hash: recovery.hash,
    };

    this.tenantsById.set(tenantId, record);
    this.tenantHashToId.set(keyHash, tenantId);
    this.tenantUserIdToId.set(userId, tenantId);
    let emailQueued = false;
    if (cleanEmail) {
      this.queueAdminEmail({
        kind: 'welcome_token',
        userId,
        toEmail: cleanEmail,
        subject: `IPcraze Recovery Token for "${userId}"`,
        bodyText: [
          `Hello ${displayName},`,
          '',
          `Your IPcraze Team Mode API key (${record.key_prefix}...) is active.`,
          `Keep your private Recovery Token safe in case you ever forget your passcode:`,
          '',
          `  User ID:        ${userId}`,
          `  Recovery Token: ${recovery.raw}`,
          '',
          `If you lose your passcode, open the Tenants & Keys page and click "Forgot Passcode / Reinstate Key" with this token.`,
          '',
          `— IPcraze Proxy Control Plane`,
        ].join('\n'),
      });
      emailQueued = true;
    }
    this.persistState();
    this.syncCsvLedger();
    this.recordEvent('tenant', `Self-service key minted for ${userId}`, record.key_prefix);

    return {
      tenant: this.toPublicTenant(record),
      api_key: rawSecret,
      recovery_token: recovery.raw,
      action: 'created',
      email_queued: emailQueued,
    };
  }

  // --- Paid Team Mode Checkout & Fulfillment ---

  createPendingCheckoutIntent(input: {
    provider: PaymentProvider;
    userId: string;
    email: string;
    passcode: string;
    name?: string;
    interval: 'monthly' | 'yearly';
  }): PendingCheckoutIntent {
    if (this.tenantMode !== 'team') {
      throw new Error('Host must be in Team Mode to create a checkout session.');
    }
    if (!this.chargeForTeamMode) {
      throw new Error('Paid Team Mode is currently disabled on this server (keys are free).');
    }
    if (!this.enabledPaymentProviders.includes(input.provider)) {
      throw new Error(`Payment provider "${input.provider}" is currently disabled by the admin.`);
    }

    const userId = this.normalizeUserId(input.userId);
    if (!USER_ID_PATTERN.test(userId)) {
      throw new Error(
        'User ID must be 2-48 characters using letters, numbers, dots, underscores, or hyphens.'
      );
    }
    const cleanEmail = input.email.trim().toLowerCase();
    if (!EMAIL_PATTERN.test(cleanEmail)) {
      throw new Error('A valid email address is required so your recovery token can be sent.');
    }
    if (!input.passcode || input.passcode.length < 4) {
      throw new Error('Passcode must be at least 4 characters.');
    }

    // If renewing an existing user, verify their passcode matches before creating checkout
    const existingId = this.tenantUserIdToId.get(userId);
    if (existingId) {
      const existing = this.tenantsById.get(existingId);
      if (existing && existing.passcode_hash && existing.passcode_salt) {
        const { matched } = verifyPasscode(
          input.passcode,
          existing.passcode_salt,
          existing.passcode_hash
        );
        if (!matched) {
          throw new Error(
            'This User ID already exists and the passcode did not match. Use Forgot Passcode to reinstate first, or pick a new User ID.'
          );
        }
      } else if (existing) {
        throw new Error('This User ID is managed by the admin. Choose a different User ID.');
      }
    }

    // Prune expired pending intents
    const nowMs = Date.now();
    for (const [ref, item] of this.pendingCheckouts.entries()) {
      if (item.expiresAtMs <= nowMs) {
        this.pendingCheckouts.delete(ref);
      }
    }
    while (this.pendingCheckouts.size >= MAX_PENDING_CHECKOUTS) {
      const oldest = this.pendingCheckouts.keys().next().value;
      if (!oldest) break;
      this.pendingCheckouts.delete(oldest);
    }

    const amount =
      input.interval === 'yearly' ? this.teamPriceYearly : this.teamPriceMonthly;
    const reference = `ipc_pay_${crypto.randomBytes(10).toString('hex')}`;
    const salt = crypto.randomBytes(16).toString('hex');
    const intent: PendingCheckoutIntent = {
      reference,
      provider: input.provider,
      userId,
      email: cleanEmail,
      displayName: (input.name && input.name.trim()) ? input.name.trim().slice(0, 64) : userId,
      passcodeSalt: salt,
      passcodeHash: hashPasscodeScrypt(input.passcode, salt),
      passcodeVault: encryptPasscodeVault(input.passcode),
      interval: input.interval,
      amount,
      currency: this.teamCurrency,
      createdAtMs: nowMs,
      expiresAtMs: nowMs + 60 * 60 * 1000,
    };
    this.pendingCheckouts.set(reference, intent);
    return intent;
  }

  attachCheckoutSessionId(reference: string, sessionId: string) {
    const intent = this.pendingCheckouts.get(reference);
    if (intent) {
      intent.sessionId = sessionId;
    }
  }

  findPendingCheckoutIntent(reference?: string, sessionId?: string): PendingCheckoutIntent | null {
    if (reference && this.pendingCheckouts.has(reference)) {
      return this.pendingCheckouts.get(reference) ?? null;
    }
    if (sessionId) {
      for (const intent of this.pendingCheckouts.values()) {
        if (intent.sessionId === sessionId) return intent;
      }
    }
    return null;
  }

  fulfillPaidCheckout(
    reference: string,
    verified: VerifiedPaymentResult
  ): TenantCreateResponse {
    if (!verified.paid) {
      throw new Error(`Payment is not completed yet (status: ${verified.rawStatus}).`);
    }

    // Strict idempotency: if already fulfilled for this payment_ref, return cached result (or reject replay)
    const idempotencyKey = `${verified.provider}:${verified.paymentRef}`;
    const cached = this.completedCheckoutResults.get(idempotencyKey);
    if (cached) {
      return cached;
    }
    if (this.processedPaymentRefs.has(idempotencyKey)) {
      throw new Error('This payment reference has already been redeemed.');
    }

    const intent = this.findPendingCheckoutIntent(
      reference || verified.metadataReference,
      verified.sessionId
    );
    if (!intent) {
      throw new Error(
        'Checkout session expired or was not initiated by this server. Contact admin with your payment reference.'
      );
    }

    // Verify amount and currency strictly match the server-side intent
    if (verified.currency.toUpperCase() !== intent.currency.toUpperCase()) {
      throw new Error(
        `Currency mismatch: expected ${intent.currency}, received ${verified.currency}.`
      );
    }
    if (verified.amountPaid + 0.01 < intent.amount) {
      throw new Error(
        `Underpaid checkout: expected ${intent.currency} ${intent.amount.toFixed(2)}, received ${verified.amountPaid.toFixed(2)}.`
      );
    }

    const nowMs = Date.now();
    const durationDays = intent.interval === 'yearly' ? 365 : 30;
    const recovery = this.mintRecoveryToken();
    const rawSecret = `ipc_${crypto.randomBytes(20).toString('hex')}`;
    const keyHash = sha256Hex(rawSecret);

    let record: InternalTenant;
    let action: 'created' | 'renewed' = 'created';
    const existingId = this.tenantUserIdToId.get(intent.userId);

    if (existingId && this.tenantsById.has(existingId)) {
      const existing = this.tenantsById.get(existingId)!;
      this.tenantHashToId.delete(existing.key_hash);
      const baseMs =
        existing.plan_expires_at && new Date(existing.plan_expires_at).getTime() > nowMs
          ? new Date(existing.plan_expires_at).getTime()
          : nowMs;
      const newExpiresMs = baseMs + durationDays * 86_400_000;
      const newGraceMs = newExpiresMs + this.planGraceDays * 86_400_000;

      existing.email = intent.email;
      existing.name = intent.displayName;
      existing.status = 'active';
      existing.evicted_at = null;
      existing.evict_reason = null;
      existing.plan_interval = intent.interval;
      existing.amount_paid = verified.amountPaid;
      existing.currency = verified.currency;
      existing.payment_provider = verified.provider;
      existing.payment_ref = verified.paymentRef;
      existing.plan_expires_at = new Date(newExpiresMs).toISOString();
      existing.grace_until = new Date(newGraceMs).toISOString();
      existing.key_hash = keyHash;
      existing.key_prefix = rawSecret.slice(0, 12);
      const existingKeys = this.ensureTenantApiKeys(existing);
      const primaryKey = existingKeys.find((k) => k.status === 'active');
      if (primaryKey) {
        this.tenantHashToId.delete(primaryKey.key_hash);
        primaryKey.status = 'revoked';
        primaryKey.revoked_at = new Date(nowMs).toISOString();
      }
      existingKeys.push({
        id: `key_${crypto.randomBytes(6).toString('hex')}`,
        label: 'Primary Key',
        key_prefix: rawSecret.slice(0, 12),
        key_hash: keyHash,
        created_at: new Date(nowMs).toISOString(),
        last_used_at: null,
        revoked_at: null,
        status: 'active',
      });
      existing.recovery_token_salt = recovery.salt;
      existing.recovery_token_hash = recovery.hash;
      existing.passcode_salt = intent.passcodeSalt;
      existing.passcode_hash = intent.passcodeHash;
      existing.passcode_vault = intent.passcodeVault;
      this.tenantHashToId.set(keyHash, existing.id);
      record = existing;
      action = 'renewed';
    } else {
      if (this.tenantsById.size >= this.maxTenants) {
        throw new Error(`Host tenant limit reached (${this.maxTenants}). Contact admin.`);
      }
      const newExpiresMs = nowMs + durationDays * 86_400_000;
      const newGraceMs = newExpiresMs + this.planGraceDays * 86_400_000;
      const tenantId = `ten_${crypto.randomBytes(6).toString('hex')}`;
      record = {
        id: tenantId,
        user_id: intent.userId,
        name: intent.displayName,
        email: intent.email,
        key_prefix: rawSecret.slice(0, 12),
        status: 'active',
        plan_interval: intent.interval,
        amount_paid: verified.amountPaid,
        currency: verified.currency,
        payment_provider: verified.provider,
        payment_ref: verified.paymentRef,
        plan_expires_at: new Date(newExpiresMs).toISOString(),
        grace_until: new Date(newGraceMs).toISOString(),
        created_at: new Date(nowMs).toISOString(),
        last_used_at: null,
        evicted_at: null,
        evict_reason: null,
        last_reinstatement_at: null,
        lease_count: 0,
        relay_count: 0,
        success_count: 0,
        key_hash: keyHash,
        passcode_salt: intent.passcodeSalt,
        passcode_hash: intent.passcodeHash,
        passcode_vault: intent.passcodeVault,
        recovery_token_salt: recovery.salt,
        recovery_token_hash: recovery.hash,
      };
      this.tenantsById.set(tenantId, record);
      this.tenantHashToId.set(keyHash, tenantId);
      this.tenantUserIdToId.set(intent.userId, tenantId);
    }

    this.processedPaymentRefs.add(idempotencyKey);
    this.pendingCheckouts.delete(intent.reference);

    this.queueAdminEmail({
      kind: 'welcome_token',
      userId: record.user_id,
      toEmail: intent.email,
      subject: `IPcraze Payment Receipt & Recovery Token (${record.user_id})`,
      bodyText: [
        `Hello ${record.name},`,
        '',
        `Thank you for activating IPcraze Team Mode (${intent.interval} plan).`,
        `Your API key (${record.key_prefix}...) is active until ${record.plan_expires_at} (+${this.planGraceDays}-day renewal grace period).`,
        '',
        `Payment Provider: ${verified.provider.toUpperCase()}`,
        `Payment Ref:      ${verified.paymentRef}`,
        `Amount Paid:      ${verified.currency} ${verified.amountPaid.toFixed(2)}`,
        '',
        `IMPORTANT — SAVE YOUR RECOVERY TOKEN:`,
        `  User ID:        ${record.user_id}`,
        `  Recovery Token: ${recovery.raw}`,
        '',
        `If you ever forget your passcode, use "Forgot Passcode / Reinstate Key" on the Tenants & Keys page with this Recovery Token.`,
        '',
        `— IPcraze Proxy Control Plane`,
      ].join('\n'),
    });

    this.persistState();
    this.syncCsvLedger();
    this.recordEvent(
      'billing',
      `Verified ${verified.provider} payment for ${record.user_id} (${action})`,
      `${verified.currency} ${verified.amountPaid.toFixed(2)} · ${verified.paymentRef}`
    );

    const response: TenantCreateResponse = {
      tenant: this.toPublicTenant(record),
      api_key: rawSecret,
      recovery_token: recovery.raw,
      action,
      email_queued: true,
    };
    this.completedCheckoutResults.set(idempotencyKey, response);
    return response;
  }

  // --- Forgotten Passcode Dual Reinstatement (Link + Temporary Code + Vault) ---

  requestPasscodeReinstatement(input: {
    userId: string;
    email: string;
    recoveryToken: string;
    paymentRef?: string;
    appOrigin: string;
  }): ReinstatementRequestResponse {
    const userId = this.normalizeUserId(input.userId);
    const cleanEmail = input.email.trim().toLowerCase();
    const cleanRecovery = input.recoveryToken.trim();
    const cleanPaymentRef = (input.paymentRef || '').trim();

    if (!userId || !cleanEmail || !cleanRecovery) {
      throw new Error('User ID, email address, and recovery token are required.');
    }

    const genericFail =
      'Verification failed. Check your User ID, registered email, recovery token, and payment reference.';

    const tenantId = this.tenantUserIdToId.get(userId);
    if (!tenantId) {
      throw new Error(genericFail);
    }
    const tenant = this.tenantsById.get(tenantId);
    if (!tenant || tenant.status === 'evicted') {
      throw new Error(genericFail);
    }
    if (!tenant.email || !timingSafeEqualStr(tenant.email.toLowerCase(), cleanEmail)) {
      throw new Error(genericFail);
    }
    if (!tenant.recovery_token_salt || !tenant.recovery_token_hash) {
      throw new Error(genericFail);
    }

    const expectedRecHash = sha256Hex(`${tenant.recovery_token_salt}:${cleanRecovery}`);
    if (!timingSafeEqualStr(expectedRecHash, tenant.recovery_token_hash)) {
      throw new Error(genericFail);
    }

    // If user supplied a payment reference, or if this is a paid tenant and ref was given, verify it
    if (cleanPaymentRef && tenant.payment_ref) {
      if (!timingSafeEqualStr(cleanPaymentRef, tenant.payment_ref)) {
        throw new Error(genericFail);
      }
    }

    const { signedToken, resetCode, expiresAtIso, reinstatementLink } =
      this.createReinstatementGrant(tenant, input.appOrigin);
    const decryptedPasscode = tenant.passcode_vault
      ? decryptPasscodeVault(tenant.passcode_vault)
      : null;

    this.queueAdminEmail({
      kind: 'passcode_reinstatement',
      userId: tenant.user_id,
      toEmail: tenant.email,
      subject: `IPcraze Passcode Reinstatement for "${tenant.user_id}"`,
      bodyText: [
        `Hello ${tenant.name},`,
        '',
        `We verified your Recovery Token against the IPcraze user ledger for User ID "${tenant.user_id}".`,
        '',
        `Option 1 — One-Time Reinstatement Link (valid 15 minutes):`,
        `  ${reinstatementLink}`,
        '',
        `Option 2 — Temporary Reset Code (valid 15 minutes):`,
        `  ${resetCode}`,
        ...(decryptedPasscode
          ? [
              '',
              `Option 3 — Your Stored Passcode (decrypted from AES-256-GCM vault):`,
              `  ${decryptedPasscode}`,
            ]
          : []),
        '',
        `If you did not request this reinstatement, rotate your API key immediately.`,
        '',
        `— IPcraze Proxy Control Plane`,
      ].join('\n'),
    });

    this.recordEvent('tenant', `Verified reinstatement request for ${tenant.user_id}`);

    return {
      verified: true,
      user_id: tenant.user_id,
      email_masked: maskEmail(tenant.email),
      reinstatement_link: reinstatementLink,
      reset_token: signedToken,
      reset_code: resetCode,
      expires_at: expiresAtIso,
      email_queued: true,
      message:
        'Identity & recovery token verified. Use the 15-minute reinstatement link or temporary reset code below to set a new passcode (and optionally regenerate your User ID).',
    };
  }

  async recoverOrRegenerateUserId(input: {
    email: string;
    recoveryToken?: string;
    paymentRef?: string;
    regenerateUserId?: boolean;
    newUserId?: string;
    appOrigin: string;
  }): Promise<UserIdRecoveryResponse> {
    const cleanEmail = input.email.trim().toLowerCase();
    const cleanRecovery = (input.recoveryToken || '').trim();
    const cleanPaymentRef = (input.paymentRef || '').trim();

    if (!EMAIL_PATTERN.test(cleanEmail)) {
      throw new Error('A valid registered email address is required.');
    }

    const matches = Array.from(this.tenantsById.values()).filter(
      (t) =>
        t.status !== 'evicted' &&
        t.email !== null &&
        timingSafeEqualStr(t.email.toLowerCase(), cleanEmail)
    );

    // Path A: Verified with Recovery Token -> can reveal & immediately regenerate User ID
    if (cleanRecovery) {
      const genericFail =
        'Verification failed. Check your registered email, recovery token, and optional payment reference.';

      const matched = matches.find((t) => {
        if (!t.recovery_token_salt || !t.recovery_token_hash) return false;
        const expected = sha256Hex(`${t.recovery_token_salt}:${cleanRecovery}`);
        return timingSafeEqualStr(expected, t.recovery_token_hash);
      });

      if (!matched) {
        throw new Error(genericFail);
      }
      if (cleanPaymentRef && matched.payment_ref) {
        if (!timingSafeEqualStr(cleanPaymentRef, matched.payment_ref)) {
          throw new Error(genericFail);
        }
      }

      const shouldRegenerate = Boolean(input.regenerateUserId || input.newUserId?.trim());
      let previousUserId = matched.user_id;
      let regenerated = false;
      let rotatedRecoveryRaw: string | undefined;

      if (shouldRegenerate) {
        const renamed = this.renameTenantUserId(matched, input.newUserId);
        previousUserId = renamed.previousUserId;
        regenerated = renamed.newUserId !== renamed.previousUserId;
        const freshRecovery = this.mintRecoveryToken();
        matched.recovery_token_salt = freshRecovery.salt;
        matched.recovery_token_hash = freshRecovery.hash;
        matched.last_reinstatement_at = new Date().toISOString();
        rotatedRecoveryRaw = freshRecovery.raw;
        this.persistState();
        this.syncCsvLedger();
        this.recordEvent(
          'tenant',
          `Regenerated User ID ${previousUserId} -> ${matched.user_id}`
        );
      }

      const { signedToken, resetCode, expiresAtIso, reinstatementLink } =
        this.createReinstatementGrant(matched, input.appOrigin);

      const emailItem = this.queueAdminEmail({
        kind: 'user_id_recovery',
        userId: matched.user_id,
        toEmail: matched.email!,
        subject: regenerated
          ? `IPcraze User ID Regenerated: "${matched.user_id}"`
          : `IPcraze User ID Recovered: "${matched.user_id}"`,
        bodyText: [
          `Hello ${matched.name},`,
          '',
          regenerated
            ? `Your IPcraze User ID has been regenerated from "${previousUserId}" to "${matched.user_id}". Your active plan and billing history remain intact.`
            : `Your registered IPcraze User ID is "${matched.user_id}".`,
          '',
          `Current User ID: ${matched.user_id}`,
          ...(rotatedRecoveryRaw
            ? [`New Recovery Token (save safely): ${rotatedRecoveryRaw}`]
            : []),
          '',
          `Need to reset your passcode or rotate your API key too?`,
          `One-Time Link (valid 15 minutes):`,
          `  ${reinstatementLink}`,
          `Temporary Reset Code: ${resetCode}`,
          '',
          `— IPcraze Proxy Control Plane`,
        ].join('\n'),
      });

      const delivery = await this.dispatchPendingEmail(emailItem.id);

      return {
        verified: true,
        regenerated,
        previous_user_id: regenerated ? previousUserId : undefined,
        user_id: matched.user_id,
        email_masked: maskEmail(matched.email!),
        reinstatement_link: reinstatementLink,
        reset_token: signedToken,
        reset_code: resetCode,
        recovery_token: rotatedRecoveryRaw,
        expires_at: expiresAtIso,
        email_queued: true,
        email_sent: delivery.sent,
        email_provider: delivery.provider,
        email_error: delivery.error,
        message: regenerated
          ? `User ID regenerated to "${matched.user_id}".${delivery.sent ? ` Confirmation emailed via ${delivery.provider}.` : ' Save your new User ID & recovery token below.'}`
          : `User ID recovered: "${matched.user_id}".${delivery.sent ? ` Details also emailed via ${delivery.provider}.` : ''}`,
      };
    }

    // Path B: Email-only Forgot User ID -> email their User ID + 15m recovery/regeneration link
    // (Never leak User ID directly in unauthenticated response)
    if (matches.length === 0) {
      return {
        verified: false,
        email_queued: false,
        email_sent: false,
        email_provider: null,
        email_error: null,
        message:
          'If an active account is registered to that email, your User ID and a 15-minute recovery & regeneration link have been sent.',
      };
    }

    // Sort newest first; issue reinstatement link for primary account and list all matching IDs
    matches.sort((a, b) => b.created_at.localeCompare(a.created_at));
    const primary = matches[0];
    const { resetCode, reinstatementLink } = this.createReinstatementGrant(
      primary,
      input.appOrigin
    );

    const allIdsList = matches.map((t) => `  - ${t.user_id} (${t.plan_interval} · ${t.status})`).join('\n');
    const emailItem = this.queueAdminEmail({
      kind: 'user_id_recovery',
      userId: primary.user_id,
      toEmail: primary.email!,
      subject: `IPcraze User ID Recovery & Regeneration Link`,
      bodyText: [
        `Hello ${primary.name},`,
        '',
        `Someone requested a User ID recovery for ${primary.email}.`,
        '',
        `Registered User ID(s) for this email:`,
        allIdsList,
        '',
        `Want to regenerate a new User ID or reset your passcode?`,
        `One-Time Recovery Link (valid 15 minutes):`,
        `  ${reinstatementLink}`,
        '',
        `Temporary 6-Character Reset Code (valid 15 minutes):`,
        `  ${resetCode}`,
        '',
        `If you did not request this email, you can safely ignore it.`,
        '',
        `— IPcraze Proxy Control Plane`,
      ].join('\n'),
    });

    const delivery = await this.dispatchPendingEmail(emailItem.id);
    this.recordEvent(
      'tenant',
      `User ID recovery requested by email for ${primary.user_id}`,
      delivery.sent ? `sent:${delivery.provider}` : 'queued'
    );

    return {
      verified: false,
      email_queued: true,
      email_sent: delivery.sent,
      email_provider: delivery.provider,
      email_error: delivery.error,
      message: delivery.sent
        ? `Your User ID and a 15-minute regeneration/reset link have been emailed to ${maskEmail(primary.email!)} via ${delivery.provider}.`
        : `Account matched, but automated email delivery is not configured yet (${delivery.error || 'missing provider key'}). Set RESEND_API_KEY or BREVO_API_KEY on Render, or enter your ipr_... Recovery Token below to verify immediately.`,
    };
  }

  completePasscodeReinstatement(input: {
    userId?: string;
    resetToken?: string;
    resetCode?: string;
    newPasscode: string;
    regenerateUserId?: boolean;
    newUserId?: string;
  }): TenantCreateResponse {
    if (!input.newPasscode || input.newPasscode.length < 4) {
      throw new Error('New passcode must be at least 4 characters.');
    }

    const nowMs = Date.now();
    let matchedGrant: ReinstatementGrant | null = null;

    if (input.resetToken && input.resetToken.includes('.')) {
      const [payloadStr, sig] = input.resetToken.trim().split('.');
      const expectedSig = crypto
        .createHmac('sha256', getReinstatementSigningKey())
        .update(payloadStr, 'utf8')
        .digest('base64url');
      if (!timingSafeEqualStr(sig || '', expectedSig)) {
        throw new Error('Invalid or tampered reinstatement link.');
      }
      try {
        const parsed = JSON.parse(
          Buffer.from(payloadStr, 'base64url').toString('utf8')
        ) as { tid?: string; uid?: string; exp?: number };
        if (!parsed.tid || !parsed.exp || parsed.exp <= nowMs) {
          throw new Error('Reinstatement link has expired. Request a fresh link.');
        }
        const grant = this.reinstatementGrants.get(parsed.tid);
        if (!grant || grant.used || grant.expiresAtMs <= nowMs) {
          throw new Error('Reinstatement link has already been used or expired.');
        }
        matchedGrant = grant;
      } catch (err) {
        if (err instanceof Error && err.message.includes('Reinstatement')) throw err;
        throw new Error('Malformed reinstatement token.');
      }
    } else if (input.resetCode && input.userId) {
      const normalizedUid = this.normalizeUserId(input.userId);
      const cleanCode = input.resetCode.trim().toUpperCase();
      for (const grant of this.reinstatementGrants.values()) {
        if (grant.used || grant.expiresAtMs <= nowMs) continue;
        if (grant.userId !== normalizedUid) continue;
        const expected = sha256Hex(`${grant.tokenId}:${cleanCode}`);
        if (timingSafeEqualStr(expected, grant.resetCodeHash)) {
          matchedGrant = grant;
          break;
        }
      }
      if (!matchedGrant) {
        throw new Error('Invalid or expired reset code for this User ID.');
      }
    } else {
      throw new Error('Provide either a signed reset_token or your user_id with reset_code.');
    }

    const tenantId = this.tenantUserIdToId.get(matchedGrant.userId);
    if (!tenantId) {
      throw new Error('Tenant account not found.');
    }
    const tenant = this.tenantsById.get(tenantId);
    if (!tenant || tenant.status === 'evicted') {
      throw new Error('Tenant account is evicted or unavailable.');
    }

    // Optional User ID regeneration / rename while preserving tenant account & billing plan
    let previousUserId: string | undefined;
    if (input.regenerateUserId || input.newUserId?.trim()) {
      const renamed = this.renameTenantUserId(tenant, input.newUserId);
      if (renamed.newUserId !== renamed.previousUserId) {
        previousUserId = renamed.previousUserId;
      }
    }

    // Consume grant immediately (one-time use)
    matchedGrant.used = true;
    this.reinstatementGrants.delete(matchedGrant.tokenId);

    // Update scrypt hash, AES-256-GCM vault, rotate API key & recovery token
    const newSalt = crypto.randomBytes(16).toString('hex');
    const newPasscodeHash = hashPasscodeScrypt(input.newPasscode, newSalt);
    const newVault = encryptPasscodeVault(input.newPasscode);
    const newRecovery = this.mintRecoveryToken();

    this.tenantHashToId.delete(tenant.key_hash);
    const newSecret = `ipc_${crypto.randomBytes(20).toString('hex')}`;
    const newKeyHash = sha256Hex(newSecret);

    tenant.passcode_salt = newSalt;
    tenant.passcode_hash = newPasscodeHash;
    tenant.passcode_vault = newVault;
    tenant.recovery_token_salt = newRecovery.salt;
    tenant.recovery_token_hash = newRecovery.hash;
    tenant.key_hash = newKeyHash;
    this.unregisterTenantKeyHashes(tenant);
    const nowReinstIso = new Date().toISOString();
    const oldKeys = this.ensureTenantApiKeys(tenant);
    for (const k of oldKeys) {
      if (k.status === 'active') {
        k.status = 'revoked';
        k.revoked_at = nowReinstIso;
      }
    }
    oldKeys.push({
      id: `key_${crypto.randomBytes(6).toString('hex')}`,
      label: 'Primary Key',
      key_prefix: newSecret.slice(0, 12),
      key_hash: newKeyHash,
      created_at: nowReinstIso,
      last_used_at: null,
      revoked_at: null,
      status: 'active',
    });
    tenant.key_hash = newKeyHash;
    tenant.key_prefix = newSecret.slice(0, 12);
    tenant.last_reinstatement_at = nowReinstIso;
    this.tenantHashToId.set(newKeyHash, tenant.id);

    if (tenant.email) {
      this.queueAdminEmail({
        kind: previousUserId ? 'user_id_recovery' : 'passcode_reinstatement',
        userId: tenant.user_id,
        toEmail: tenant.email,
        subject: previousUserId
          ? `IPcraze User ID Regenerated & Key Rotated (${tenant.user_id})`
          : `IPcraze Passcode Updated & Key Rotated (${tenant.user_id})`,
        bodyText: [
          `Hello ${tenant.name},`,
          '',
          previousUserId
            ? `Your IPcraze User ID was regenerated from "${previousUserId}" to "${tenant.user_id}", your passcode was updated, and your API key was rotated.`
            : `Your IPcraze passcode was updated and your API key was rotated for User ID "${tenant.user_id}".`,
          '',
          `Active User ID:     ${tenant.user_id}`,
          `New Key Prefix:     ${tenant.key_prefix}...`,
          `New Recovery Token: ${newRecovery.raw}`,
          '',
          `Save your new Recovery Token safely in case you ever need to recover your account again.`,
          '',
          `— IPcraze Proxy Control Plane`,
        ].join('\n'),
      });
    }

    this.persistState();
    this.syncCsvLedger();
    this.recordEvent(
      'tenant',
      previousUserId
        ? `Regenerated User ID (${previousUserId} -> ${tenant.user_id}) & rotated key`
        : `Reinstated passcode & rotated key for ${tenant.user_id}`
    );

    return {
      tenant: this.toPublicTenant(tenant),
      api_key: newSecret,
      recovery_token: newRecovery.raw,
      previous_user_id: previousUserId,
      action: 'rotated',
      email_queued: Boolean(tenant.email),
    };
  }

  evictTenant(tenantId: string, reason = 'admin_evicted_user'): TenantRecord {
    const tenant = this.tenantsById.get(tenantId);
    if (!tenant) {
      throw new Error('Tenant not found');
    }
    tenant.status = 'evicted';
    tenant.evicted_at = new Date().toISOString();
    tenant.evict_reason = reason;
    this.unregisterTenantKeyHashes(tenant);
    this.persistState();
    this.syncCsvLedger();
    this.recordEvent('tenant', `Evicted tenant ${tenant.user_id}`, reason);
    return this.toPublicTenant(tenant);
  }

  restoreTenant(tenantId: string): TenantRecord {
    const tenant = this.tenantsById.get(tenantId);
    if (!tenant) {
      throw new Error('Tenant not found');
    }
    tenant.status = 'active';
    tenant.evicted_at = null;
    tenant.evict_reason = null;
    tenant.last_used_at = new Date().toISOString();
    this.registerTenantKeyHashes(tenant);
    this.persistState();
    this.syncCsvLedger();
    this.recordEvent('tenant', `Restored tenant ${tenant.user_id}`);
    return this.toPublicTenant(tenant);
  }

  getConfigView(isAdmin = false): PoolConfigView {
    const defaultSet = new Set(DEFAULT_PROXY_SOURCES);
    const revealedForCaller = isAdmin && this.exposeSources;
    const visibleSources = revealedForCaller
      ? [...this.enabledSources]
      : this.enabledSources.filter((s) => !defaultSet.has(s));
    const hiddenCount = revealedForCaller
      ? 0
      : this.enabledSources.filter((s) => defaultSet.has(s)).length;

    return {
      echo_url: this.echoUrl,
      echo_mode: this.echoMode,
      tenant_mode: this.tenantMode,
      pool_visibility: this.poolVisibility,
      expose_sources: revealedForCaller,
      validation_timeout_sec: this.validationTimeoutSec,
      max_concurrency: this.maxConcurrency,
      min_pool_size: this.minPoolSize,
      max_pool_size: this.maxPoolSize,
      quarantine_ttl_sec: this.quarantineTtlSec,
      inactive_ttl_days: this.inactiveTtlDays,
      auto_evict_inactive: this.autoEvictInactive,
      health_sweep_interval_sec: this.healthSweepIntervalSec,
      tenant_rpm_limit: this.tenantRpmLimit,
      max_tenants: this.maxTenants,
      session_ttl_sec: this.sessionTtlSec,
      gateway_enabled: false,
      gateway_port: 8080,
      telegram_configured: Boolean(this.telegramBotToken.trim() && this.telegramChatId.trim()),
      discord_configured: Boolean(this.discordWebhookUrl.trim()),
      telegram_chat_id: isAdmin ? this.telegramChatId : '',
      telegram_bot_token_masked: isAdmin ? maskSecret(this.telegramBotToken) : '',
      discord_webhook_masked: isAdmin ? maskSecret(this.discordWebhookUrl) : '',
      enabled_protocols: [...this.enabledProtocols],
      enabled_sources: visibleSources,
      hidden_source_count: hiddenCount,
      charge_for_team_mode: this.chargeForTeamMode,
      team_price_monthly: this.teamPriceMonthly,
      team_price_yearly: this.teamPriceYearly,
      team_currency: this.teamCurrency,
      plan_grace_days: this.planGraceDays,
      enabled_payment_providers: [...this.enabledPaymentProviders],
      provider_status: getPaymentProviderStatus(),
      ads_enabled: this.adsEnabled,
      ads_provider: this.adsProvider,
      ads_hide_for_paid_tenants: this.adsHideForPaidTenants,
      adsense_client: this.adsenseClient,
      adsense_slot_top: this.adsenseSlotTop,
      adsense_slot_bottom: this.adsenseSlotBottom,
      custom_ad_badge: this.customAdBadge,
      custom_ad_title: this.customAdTitle,
      custom_ad_description: this.customAdDescription,
      custom_ad_cta: this.customAdCta,
      custom_ad_url: this.customAdUrl,
      custom_ad_image_url: this.customAdImageUrl,
    };
  }

  private recordManualSources(ownerKey: string, urls: string[]) {
    if (urls.length === 0) return;
    const defaultSet = new Set(DEFAULT_PROXY_SOURCES);
    let set = this.manualSourceHistory.get(ownerKey);
    if (!set) {
      set = new Set<string>();
      this.manualSourceHistory.set(ownerKey, set);
    }
    for (const url of urls) {
      if (!defaultSet.has(url)) {
        set.add(url);
      }
    }
  }

  updateConfig(
    patch: PoolConfigUpdate,
    options: { isAdmin?: boolean; ownerKey?: string } = {}
  ): PoolConfigView {
    const isAdmin = options.isAdmin ?? true;
    const ownerKey = options.ownerKey ?? 'admin';

    if (isAdmin) {
      if (typeof patch.echo_url === 'string' && patch.echo_url.trim()) {
        this.echoUrl = patch.echo_url.trim();
      }
      if (patch.echo_mode === 'auto' || patch.echo_mode === 'http' || patch.echo_mode === 'https') {
        this.echoMode = patch.echo_mode;
      }
      if (patch.tenant_mode === 'personal' || patch.tenant_mode === 'team') {
        this.tenantMode = patch.tenant_mode;
      }
      if (patch.pool_visibility === 'admin_only' || patch.pool_visibility === 'authenticated') {
        this.poolVisibility = patch.pool_visibility;
      }
      if (typeof patch.expose_sources === 'boolean') {
        this.exposeSources = patch.expose_sources;
      }
      if (typeof patch.validation_timeout_sec === 'number') {
        this.validationTimeoutSec = Math.min(5.0, Math.max(3.0, patch.validation_timeout_sec));
      }
      if (typeof patch.max_concurrency === 'number') {
        this.maxConcurrency = Math.min(200, Math.max(5, Math.round(patch.max_concurrency)));
      }
      if (typeof patch.min_pool_size === 'number') {
        this.minPoolSize = Math.min(500, Math.max(1, Math.round(patch.min_pool_size)));
      }
      if (typeof patch.max_pool_size === 'number') {
        this.maxPoolSize = Math.min(1000, Math.max(10, Math.round(patch.max_pool_size)));
      }
      if (typeof patch.quarantine_ttl_sec === 'number') {
        this.quarantineTtlSec = Math.min(86400, Math.max(30, Math.round(patch.quarantine_ttl_sec)));
      }
      if (typeof patch.inactive_ttl_days === 'number') {
        this.inactiveTtlDays = Math.min(90, Math.max(1, Math.round(patch.inactive_ttl_days)));
      }
      if (typeof patch.auto_evict_inactive === 'boolean') {
        this.autoEvictInactive = patch.auto_evict_inactive;
      }
      if (typeof patch.health_sweep_interval_sec === 'number') {
        this.healthSweepIntervalSec = Math.min(
          3600,
          Math.max(0, Math.round(patch.health_sweep_interval_sec))
        );
        this.scheduleSweepTimer();
      }
      if (typeof patch.tenant_rpm_limit === 'number') {
        this.tenantRpmLimit = Math.min(10000, Math.max(10, Math.round(patch.tenant_rpm_limit)));
      }
      if (typeof patch.max_tenants === 'number') {
        this.maxTenants = Math.min(50000, Math.max(10, Math.round(patch.max_tenants)));
      }
      if (typeof patch.session_ttl_sec === 'number') {
        this.sessionTtlSec = Math.min(86400, Math.max(30, Math.round(patch.session_ttl_sec)));
      }
      if (typeof patch.telegram_bot_token === 'string') {
        this.telegramBotToken = patch.telegram_bot_token.trim();
      }
      if (typeof patch.telegram_chat_id === 'string') {
        this.telegramChatId = patch.telegram_chat_id.trim();
      }
      if (typeof patch.discord_webhook_url === 'string') {
        this.discordWebhookUrl = validateDiscordWebhookUrl(patch.discord_webhook_url);
      }
      if (Array.isArray(patch.enabled_protocols) && patch.enabled_protocols.length > 0) {
        this.enabledProtocols = Array.from(new Set(patch.enabled_protocols));
      }
      if (typeof patch.charge_for_team_mode === 'boolean') {
        this.chargeForTeamMode = patch.charge_for_team_mode;
      }
      if (typeof patch.team_price_monthly === 'number' && Number.isFinite(patch.team_price_monthly)) {
        this.teamPriceMonthly = Math.min(10000, Math.max(0.5, Number(patch.team_price_monthly.toFixed(2))));
      }
      if (typeof patch.team_price_yearly === 'number' && Number.isFinite(patch.team_price_yearly)) {
        this.teamPriceYearly = Math.min(100000, Math.max(1.0, Number(patch.team_price_yearly.toFixed(2))));
      }
      if (typeof patch.team_currency === 'string' && /^[A-Za-z]{3}$/.test(patch.team_currency.trim())) {
        this.teamCurrency = patch.team_currency.trim().toUpperCase();
      }
      if (typeof patch.plan_grace_days === 'number' && Number.isFinite(patch.plan_grace_days)) {
        this.planGraceDays = Math.min(30, Math.max(0, Math.round(patch.plan_grace_days)));
      }
      if (Array.isArray(patch.enabled_payment_providers)) {
        const filtered = patch.enabled_payment_providers.filter((p): p is PaymentProvider =>
          VALID_PROVIDERS.includes(p)
        );
        this.enabledPaymentProviders = Array.from(new Set(filtered));
      }
      if (typeof patch.ads_enabled === 'boolean') {
        this.adsEnabled = patch.ads_enabled;
      }
      if (patch.ads_provider && VALID_ADS_PROVIDERS.includes(patch.ads_provider)) {
        this.adsProvider = patch.ads_provider;
      }
      if (typeof patch.ads_hide_for_paid_tenants === 'boolean') {
        this.adsHideForPaidTenants = patch.ads_hide_for_paid_tenants;
      }
      if (typeof patch.adsense_client === 'string') {
        this.adsenseClient = sanitizeAdsenseClient(patch.adsense_client);
      }
      if (typeof patch.adsense_slot_top === 'string') {
        this.adsenseSlotTop = sanitizeAdSlot(patch.adsense_slot_top);
      }
      if (typeof patch.adsense_slot_bottom === 'string') {
        this.adsenseSlotBottom = sanitizeAdSlot(patch.adsense_slot_bottom);
      }
      if (typeof patch.custom_ad_badge === 'string') {
        this.customAdBadge = patch.custom_ad_badge.trim().slice(0, 24) || 'Sponsored';
      }
      if (typeof patch.custom_ad_title === 'string') {
        this.customAdTitle = patch.custom_ad_title.trim().slice(0, 90);
      }
      if (typeof patch.custom_ad_description === 'string') {
        this.customAdDescription = patch.custom_ad_description.trim().slice(0, 200);
      }
      if (typeof patch.custom_ad_cta === 'string') {
        this.customAdCta = patch.custom_ad_cta.trim().slice(0, 32) || 'Learn More';
      }
      if (typeof patch.custom_ad_url === 'string') {
        this.customAdUrl = sanitizeSafeHttpsUrl(patch.custom_ad_url);
      }
      if (typeof patch.custom_ad_image_url === 'string') {
        this.customAdImageUrl = sanitizeSafeHttpsUrl(patch.custom_ad_image_url);
      }
    }

    if (Array.isArray(patch.enabled_sources)) {
      const cleaned = patch.enabled_sources.map((s) => s.trim()).filter(Boolean);
      const defaultSet = new Set(DEFAULT_PROXY_SOURCES);
      const customUrls = cleaned.filter((s) => !defaultSet.has(s));
      this.recordManualSources(ownerKey, customUrls);

      if (isAdmin && this.exposeSources) {
        this.enabledSources = Array.from(new Set(cleaned));
      } else {
        const keptDefaults = this.enabledSources.filter((s) => defaultSet.has(s));
        this.enabledSources = Array.from(new Set([...keptDefaults, ...customUrls]));
      }
    }

    this.persistState();
    this.recordEvent(
      'config',
      isAdmin ? 'Updated pool configuration' : `Updated custom sources (${ownerKey})`,
      `echo=${this.echoMode}`
    );
    return this.getConfigView(isAdmin);
  }

  reinjectDefaultSources(isAdmin = true, ownerKey = 'admin'): PoolConfigView {
    const activeSet = new Set(this.enabledSources);

    if (isAdmin) {
      const allManual = Array.from(this.manualSourceHistory.values()).flatMap((set) =>
        Array.from(set)
      );
      this.enabledSources = Array.from(
        new Set([...DEFAULT_PROXY_SOURCES, ...this.enabledSources, ...allManual])
      );
      this.persistState();
      this.recordEvent('config', 'Admin reinjected default & saved scraping sources');
      return this.getConfigView(true);
    }

    const ownerManual = Array.from(this.manualSourceHistory.get(ownerKey) ?? []);
    const deletedManual = ownerManual.filter((url) => !activeSet.has(url));
    if (deletedManual.length === 0) {
      throw new Error(
        'Admin PROXY_POOL_API_KEY required to reinject built-in scraping sources (no deleted manual directory URLs found for your key).'
      );
    }
    this.enabledSources = Array.from(new Set([...this.enabledSources, ...deletedManual]));
    this.persistState();
    this.recordEvent(
      'config',
      `Restored ${deletedManual.length} deleted manual source(s)`,
      ownerKey
    );
    return this.getConfigView(false);
  }

  getPoolVisibility(): PoolVisibility {
    return this.poolVisibility;
  }

  private redactEndpointText(text: string): string {
    return text
      .replace(/\b(?:https?|socks[45]):\/\/[^\s,;)]+/gi, '[redacted-endpoint]')
      .replace(/\b(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?\b/g, '[redacted-ip]');
  }

  getSnapshot(viewer: 'anonymous' | 'tenant' | 'admin' | boolean = 'anonymous'): PoolSnapshot {
    const role: 'anonymous' | 'tenant' | 'admin' =
      typeof viewer === 'boolean' ? (viewer ? 'admin' : 'anonymous') : viewer;
    const isAdmin = role === 'admin';
    const canViewRawProxies =
      isAdmin || (role === 'tenant' && this.poolVisibility === 'authenticated');

    this.purgeExpiredQuarantine();
    this.purgeExpiredStickySessions();
    this.purgeInactiveTenants(false);
    const defaultSet = new Set(DEFAULT_PROXY_SOURCES);
    const revealBuiltins = isAdmin && this.exposeSources;
    const rawSorted = Array.from(this.proxies.values()).sort((a, b) => a.latency_ms - b.latency_ms);

    let medianLatency: number | null = null;
    if (rawSorted.length > 0) {
      const mid = Math.floor(rawSorted.length / 2);
      medianLatency =
        rawSorted.length % 2 === 1
          ? rawSorted[mid].latency_ms
          : Math.round((rawSorted[mid - 1].latency_ms + rawSorted[mid].latency_ms) / 2);
    }

    const PREVIEW_LIMIT = 2;
    let previewRevealed = 0;

    const visibleProxies: ProxyRecord[] = rawSorted.map((p) => {
      const safeSource =
        !revealBuiltins && defaultSet.has(p.source)
          ? 'built-in-directory'
          : !canViewRawProxies
            ? 'custom-directory'
            : p.source;
      if (!canViewRawProxies) {
        // Reveal up to 2 fastest public (non-auth) live proxies as a visitor teaser
        if (!p.has_auth && previewRevealed < PREVIEW_LIMIT) {
          previewRevealed += 1;
          return {
            ...p,
            id: `preview:${sha256Hex(p.id).slice(0, 12)}`,
            source: safeSource,
            is_preview: true,
          };
        }
        return {
          ...p,
          id: `redacted:${sha256Hex(p.id).slice(0, 12)}`,
          host: '•••.•••.•••.•••',
          port: 0,
          exit_ip: null,
          source: safeSource,
          is_preview: false,
        };
      }
      return safeSource !== p.source ? { ...p, source: safeSource } : p;
    });

    const visibleEvents: AuditEvent[] = canViewRawProxies
      ? [...this.events]
      : this.events.map((evt) => ({
          ...evt,
          message: this.redactEndpointText(evt.message),
          detail: evt.detail ? this.redactEndpointText(evt.detail) : null,
        }));

    const tenants = Array.from(this.tenantsById.values());
    return {
      runtime: 'nextjs-runtime',
      viewer: {
        authenticated: role !== 'anonymous',
        role,
        proxies_redacted: !canViewRawProxies,
        preview_only: !canViewRawProxies && previewRevealed > 0,
        preview_limit: PREVIEW_LIMIT,
        hidden_proxies_count: !canViewRawProxies
          ? Math.max(0, rawSorted.length - previewRevealed)
          : 0,
      },
      metrics: {
        healthy_count: rawSorted.length,
        quarantined_count: this.quarantine.size,
        median_latency_ms: medianLatency,
        total_leases: this.totalLeases,
        total_evictions: this.totalEvictions,
        total_relays: this.totalRelays,
        successful_relays: this.successfulRelays,
        active_tenants_count: tenants.filter((t) => t.status === 'active').length,
        evicted_tenants_count: tenants.filter((t) => t.status === 'evicted').length,
        gateway_active_connections: 0,
        active_sticky_sessions: this.stickySessions.size,
        replenish_in_flight: this.replenishPromise !== null,
        last_replenish_at: this.lastReplenishAt,
      },
      config: this.getConfigView(isAdmin),
      proxies: visibleProxies,
      events: visibleEvents,
    };
  }

  renderPrometheusMetrics(): string {
    this.purgeExpiredQuarantine();
    this.purgeExpiredStickySessions();
    const sorted = Array.from(this.proxies.values()).sort((a, b) => a.latency_ms - b.latency_ms);
    let med = 0;
    if (sorted.length > 0) {
      const mid = Math.floor(sorted.length / 2);
      med =
        sorted.length % 2 === 1
          ? sorted[mid].latency_ms
          : Math.round((sorted[mid - 1].latency_ms + sorted[mid].latency_ms) / 2);
    }
    const tenants = Array.from(this.tenantsById.values());
    const activeTenants = tenants.filter((t) => t.status === 'active').length;
    const evictedTenants = tenants.filter((t) => t.status === 'evicted').length;

    return [
      '# HELP ipcraze_healthy_proxies Current validated healthy proxies in pool',
      '# TYPE ipcraze_healthy_proxies gauge',
      `ipcraze_healthy_proxies ${this.proxies.size}`,
      '# HELP ipcraze_quarantined_proxies Current proxies in cooldown quarantine',
      '# TYPE ipcraze_quarantined_proxies gauge',
      `ipcraze_quarantined_proxies ${this.quarantine.size}`,
      '# HELP ipcraze_median_latency_ms Median proxy echo latency in milliseconds',
      '# TYPE ipcraze_median_latency_ms gauge',
      `ipcraze_median_latency_ms ${med}`,
      '# HELP ipcraze_leases_total Total proxy leases served',
      '# TYPE ipcraze_leases_total counter',
      `ipcraze_leases_total ${this.totalLeases}`,
      '# HELP ipcraze_evictions_total Total proxy evictions recorded',
      '# TYPE ipcraze_evictions_total counter',
      `ipcraze_evictions_total ${this.totalEvictions}`,
      '# HELP ipcraze_relays_total Total relay attempts',
      '# TYPE ipcraze_relays_total counter',
      `ipcraze_relays_total ${this.totalRelays}`,
      '# HELP ipcraze_relays_successful_total Total successful relay responses',
      '# TYPE ipcraze_relays_successful_total counter',
      `ipcraze_relays_successful_total ${this.successfulRelays}`,
      '# HELP ipcraze_active_tenants Active multi-tenant API keys',
      '# TYPE ipcraze_active_tenants gauge',
      `ipcraze_active_tenants ${activeTenants}`,
      '# HELP ipcraze_evicted_tenants Evicted multi-tenant API keys',
      '# TYPE ipcraze_evicted_tenants gauge',
      `ipcraze_evicted_tenants ${evictedTenants}`,
      '# HELP ipcraze_active_sticky_sessions Active sticky session bindings',
      '# TYPE ipcraze_active_sticky_sessions gauge',
      `ipcraze_active_sticky_sessions ${this.stickySessions.size}`,
    ].join('\n') + '\n';
  }

  private parseCandidates(text: string, sourceUrl: string): CandidateProxy[] {
    const lowerUrl = sourceUrl.toLowerCase();
    const inferredProto: ProxyProtocol = lowerUrl.includes('socks4')
      ? 'socks4'
      : lowerUrl.includes('socks')
        ? 'socks5'
        : 'http';
    const htmlProto: ProxyProtocol = lowerUrl.includes('sslproxies') ? 'https' : inferredProto;

    const results: CandidateProxy[] = [];
    const seen = new Set<string>();

    const htmlRegex =
      /<tr[^>]*>\s*<td[^>]*>\s*((?:\d{1,3}\.){3}\d{1,3})\s*<\/td>\s*<td[^>]*>\s*(\d{2,5})\s*<\/td>(?:\s*<td[^>]*>\s*([A-Z]{2})\s*<\/td>)?/gi;
    let match: RegExpExecArray | null;
    while ((match = htmlRegex.exec(text)) !== null) {
      const host = match[1];
      const port = Number(match[2]);
      const country = match[3]?.toUpperCase() || null;
      if (port >= 1 && port <= 65535 && isPublicIPv4(host)) {
        const id = `${htmlProto}://${host}:${port}`;
        if (!seen.has(id)) {
          seen.add(id);
          results.push({ id, protocol: htmlProto, host, port, source: sourceUrl, country });
        }
      }
    }

    const lineRegex =
      /(?:(https?|socks4|socks5):\/\/)?(?:([^:\s/@]+):([^@\s/]+)@)?((?:\d{1,3}\.){3}\d{1,3}):(\d{2,5})(?:[:\s,]+([A-Z]{2})\b)?/gi;
    while ((match = lineRegex.exec(text)) !== null) {
      const proto = (match[1]?.toLowerCase() as ProxyProtocol | undefined) ?? inferredProto;
      const username = match[2];
      const password = match[3];
      const host = match[4];
      const port = Number(match[5]);
      const country = match[6]?.toUpperCase() || null;
      if (port >= 1 && port <= 65535 && isPublicIPv4(host)) {
        const id = `${proto}://${host}:${port}`;
        if (!seen.has(id)) {
          seen.add(id);
          results.push({
            id,
            protocol: proto,
            host,
            port,
            source: sourceUrl,
            username,
            password,
            country,
          });
        }
      }
    }

    return results;
  }

  private async scrapeSource(sourceUrl: string): Promise<CandidateProxy[]> {
    try {
      let currentUrl = sourceUrl;
      for (let hop = 0; hop < 3; hop += 1) {
        await validateOutboundUrl(currentUrl, this.allowPrivateRelay);
        const res = await fetch(currentUrl, {
          headers: { 'User-Agent': 'IPcraze/1.0' },
          redirect: 'manual',
          signal: AbortSignal.timeout(8000),
        });
        if (res.status >= 300 && res.status < 400) {
          const loc = res.headers.get('location');
          if (!loc) return [];
          currentUrl = new URL(loc, currentUrl).toString();
          continue;
        }
        if (!res.ok) return [];
        const reader = res.body?.getReader();
        if (!reader) {
          const text = await res.text();
          return this.parseCandidates(text.slice(0, MAX_SCRAPE_SOURCE_BYTES), sourceUrl);
        }
        const chunks: Uint8Array[] = [];
        let totalBytes = 0;
        try {
          while (totalBytes < MAX_SCRAPE_SOURCE_BYTES) {
            const { done, value } = await reader.read();
            if (done || !value) break;
            const remaining = MAX_SCRAPE_SOURCE_BYTES - totalBytes;
            chunks.push(value.byteLength > remaining ? value.subarray(0, remaining) : value);
            totalBytes += Math.min(value.byteLength, remaining);
            if (totalBytes >= MAX_SCRAPE_SOURCE_BYTES) {
              await reader.cancel().catch(() => undefined);
              break;
            }
          }
        } finally {
          reader.releaseLock();
        }
        const text = Buffer.concat(chunks).toString('utf8');
        return this.parseCandidates(text, sourceUrl);
      }
      return [];
    } catch {
      return [];
    }
  }

  private classifyAnonymity(rawBody: string, exitIp: string | null): AnonymityLevel {
    const lower = rawBody.toLowerCase();
    if (this.hostPublicIp && exitIp && exitIp === this.hostPublicIp) {
      return 'transparent';
    }
    if (lower.includes('x-forwarded-for') || lower.includes('x-real-ip') || lower.includes('"via"')) {
      if (this.hostPublicIp && rawBody.includes(this.hostPublicIp)) {
        return 'transparent';
      }
      return 'anonymous';
    }
    return exitIp ? 'elite' : 'unknown';
  }

  private async validateCandidate(candidate: CandidateProxy): Promise<ProxyRecord | null> {
    if (!this.enabledProtocols.includes(candidate.protocol)) return null;
    if (this.isQuarantined(candidate.id)) return null;

    const targetUrl = this.resolveEchoUrl(candidate.protocol);
    try {
      const res = await performProxiedHttpRequest({
        protocol: candidate.protocol,
        proxyHost: candidate.host,
        proxyPort: candidate.port,
        proxyUsername: candidate.username,
        proxyPassword: candidate.password,
        targetUrl,
        method: 'GET',
        timeoutMs: Math.round(this.validationTimeoutSec * 1000),
      });
      if (res.statusCode >= 400) return null;
      const { exitIp, country: detectedCountry } = extractExitInfo(res.body);
      const anonymity = this.classifyAnonymity(res.body, exitIp);
      let resolvedCountry = normalizeIso2(candidate.country) ?? detectedCountry;
      if (!resolvedCountry) {
        resolvedCountry = await lookupIpCountry(exitIp || candidate.host);
      }
      const supportsHttps =
        targetUrl.toLowerCase().startsWith('https://') ||
        candidate.protocol === 'socks5' ||
        candidate.protocol === 'https';
      if (candidate.username !== undefined && candidate.password !== undefined) {
        this.proxyAuth.set(candidate.id, [candidate.username, candidate.password]);
      }
      return {
        id: candidate.id,
        protocol: candidate.protocol,
        host: candidate.host,
        port: candidate.port,
        latency_ms: res.latencyMs,
        success_count: 1,
        failure_count: 0,
        last_checked_at: new Date().toISOString(),
        last_leased_at: null,
        source: candidate.source,
        exit_ip: exitIp,
        anonymity,
        country: resolvedCountry,
        has_auth: Boolean(candidate.username && candidate.password),
        supports_https: supportsHttps,
      };
    } catch {
      return null;
    }
  }

  async runHealthSweep(): Promise<{ checked: number; evicted: number; admitted: number }> {
    if (this.sweepPromise) {
      return this.sweepPromise;
    }
    this.sweepPromise = (async () => {
      try {
        this.purgeExpiredQuarantine();
        this.purgeInactiveTenants(false);
        const cutoffMs = Date.now() - Math.max(60, this.healthSweepIntervalSec || 180) * 1000;
        const stale = Array.from(this.proxies.values())
          .filter((p) => new Date(p.last_checked_at).getTime() <= cutoffMs)
          .sort((a, b) => a.last_checked_at.localeCompare(b.last_checked_at))
          .slice(0, this.maxConcurrency);

        let evicted = 0;
        let idx = 0;
        const workerCount = Math.min(20, Math.max(1, stale.length));
        if (stale.length > 0) {
          await Promise.all(
            Array.from({ length: workerCount }, async () => {
              while (idx < stale.length) {
                const existing = stale[idx];
                idx += 1;
                const creds = this.proxyAuth.get(existing.id);
                const updated = await this.validateCandidate({
                  id: existing.id,
                  protocol: existing.protocol,
                  host: existing.host,
                  port: existing.port,
                  source: existing.source,
                  username: creds?.[0],
                  password: creds?.[1],
                  country: existing.country,
                });
                if (!updated) {
                  this.evictProxy(existing.id, 'health_sweep_failed');
                  evicted += 1;
                } else {
                  updated.success_count = existing.success_count + 1;
                  updated.last_leased_at = existing.last_leased_at;
                  this.proxies.set(existing.id, updated);
                }
              }
            })
          );
        }

        let admitted = 0;
        if (this.proxies.size < this.minPoolSize) {
          admitted = await this.replenishPool();
        }
        if (stale.length > 0 || admitted > 0) {
          this.persistState();
          this.recordEvent(
            'validate',
            `Health sweep checked ${stale.length} stale proxy(s)`,
            `evicted=${evicted}, admitted=${admitted}`
          );
        }
        return { checked: stale.length, evicted, admitted };
      } finally {
        this.sweepPromise = null;
      }
    })();
    return this.sweepPromise;
  }

  runCronTick(mode: 'ping' | 'sweep' = 'sweep'): {
    ok: true;
    mode: 'ping' | 'sweep';
    healthy_count: number;
    min_pool_size: number;
    quarantined_count: number;
    pruned_inactive: number;
    sweep_triggered: boolean;
    replenish_in_flight: boolean;
    timestamp: string;
  } {
    this.purgeExpiredQuarantine();
    this.purgeExpiredStickySessions();
    const pruneResult = this.purgeInactiveTenants(false);

    let sweepTriggered = false;
    if (mode === 'sweep' && !this.sweepPromise) {
      sweepTriggered = true;
      void this.runHealthSweep().catch(() => {
        // Sweep errors are already logged to audit stream
      });
    }

    return {
      ok: true,
      mode,
      healthy_count: this.proxies.size,
      min_pool_size: this.minPoolSize,
      quarantined_count: this.quarantine.size,
      pruned_inactive: pruneResult.evicted_count,
      sweep_triggered: sweepTriggered,
      replenish_in_flight: this.replenishPromise !== null,
      timestamp: new Date().toISOString(),
    };
  }

  async replenishPool(): Promise<number> {
    if (this.replenishPromise) {
      return this.replenishPromise;
    }

    this.replenishPromise = (async () => {
      try {
        this.purgeExpiredQuarantine();
        const scraped = await Promise.all(
          this.enabledSources.map((src) => this.scrapeSource(src))
        );
        const deduped = new Map<string, CandidateProxy>();
        for (const list of scraped) {
          for (const cand of list) {
            if (
              this.enabledProtocols.includes(cand.protocol) &&
              !this.proxies.has(cand.id) &&
              !this.isQuarantined(cand.id)
            ) {
              deduped.set(cand.id, cand);
            }
          }
        }

        const candidates = Array.from(deduped.values());
        for (let i = candidates.length - 1; i > 0; i -= 1) {
          const j = Math.floor(Math.random() * (i + 1));
          [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
        }
        const batch = candidates.slice(0, MAX_CANDIDATES_PER_SCRAPE);

        this.recordEvent(
          'ingest',
          `Scraped ${batch.length} candidate proxies`,
          `${this.enabledSources.length} sources`
        );

        if (batch.length === 0) {
          this.lastReplenishAt = new Date().toISOString();
          this.maybeTriggerLowPoolAlert('Scrape returned 0 candidates');
          return 0;
        }

        let admitted = 0;
        let idx = 0;
        const workerCount = Math.min(this.maxConcurrency, Math.max(1, batch.length));

        const workers = Array.from({ length: workerCount }, async () => {
          while (idx < batch.length) {
            const current = batch[idx];
            idx += 1;
            const record = await this.validateCandidate(current);
            if (record) {
              if (this.proxies.size >= this.maxPoolSize) {
                let slowest: ProxyRecord | null = null;
                for (const p of this.proxies.values()) {
                  if (!slowest || p.latency_ms > slowest.latency_ms) {
                    slowest = p;
                  }
                }
                if (slowest && record.latency_ms < slowest.latency_ms) {
                  this.proxies.delete(slowest.id);
                  this.proxyAuth.delete(slowest.id);
                } else {
                  continue;
                }
              }
              this.proxies.set(record.id, record);
              admitted += 1;
            }
          }
        });

        await Promise.all(workers);
        this.lastReplenishAt = new Date().toISOString();
        this.persistState();
        this.recordEvent(
          'replenish',
          `Admitted ${admitted} validated proxies`,
          `healthy=${this.proxies.size}`
        );
        if (this.proxies.size === 0) {
          this.maybeTriggerLowPoolAlert('Validation admitted 0 healthy proxies');
        }
        return admitted;
      } finally {
        this.replenishPromise = null;
      }
    })();

    return this.replenishPromise;
  }

  triggerBackgroundReplenish(): boolean {
    const now = Date.now();
    if (
      this.proxies.size >= this.minPoolSize ||
      this.replenishPromise ||
      now - this.lastBgReplenishTriggerTs < BACKGROUND_REPLENISH_MIN_GAP_MS
    ) {
      return false;
    }
    this.lastBgReplenishTriggerTs = now;
    void this.replenishPool().catch((err) => {
      this.recordEvent(
        'replenish',
        'Background replenish error',
        err instanceof Error ? err.message : 'Unknown error'
      );
    });
    return true;
  }

  private formatProxyUrl(rec: ProxyRecord, includeAuth = false): string {
    if (includeAuth) {
      const creds = this.proxyAuth.get(rec.id);
      if (creds) {
        return `${rec.protocol}://${creds[0]}:${creds[1]}@${rec.host}:${rec.port}`;
      }
    }
    return rec.id;
  }

  leaseProxy(
    protocols?: ProxyProtocol[],
    excludeIds?: Set<string>,
    tenantId?: string | null,
    options?: {
      sessionId?: string | null;
      anonymity?: AnonymityLevel | null;
      country?: string | null;
      preferHttps?: boolean;
    }
  ): LeaseResponse | null {
    this.purgeExpiredStickySessions();
    const cleanSession = options?.sessionId?.trim() || null;
    const cleanCountry = options?.country?.trim().toUpperCase() || null;
    const anonymity = options?.anonymity ?? null;
    const preferHttps = Boolean(options?.preferHttps) && (!protocols || protocols.length === 0);

    let chosen: ProxyRecord | null = null;
    if (cleanSession) {
      const binding = this.stickySessions.get(cleanSession);
      if (binding && binding.expiresAt > Date.now()) {
        const pinned = this.proxies.get(binding.proxyId);
        if (
          pinned &&
          (!protocols || protocols.length === 0 || protocols.includes(pinned.protocol)) &&
          (!excludeIds || !excludeIds.has(pinned.id)) &&
          (!anonymity || pinned.anonymity === anonymity) &&
          (!cleanCountry || pinned.country === cleanCountry) &&
          (!preferHttps || pinned.supports_https !== false)
        ) {
          chosen = pinned;
          this.stickySessions.delete(cleanSession);
          this.stickySessions.set(cleanSession, binding);
        }
      }
    }

    if (!chosen) {
      const avoidMap = tenantId ? this.getActiveCallerAvoidMap(tenantId) : null;
      const baseEligible = Array.from(this.proxies.values()).filter((p) => {
        if (protocols && protocols.length > 0 && !protocols.includes(p.protocol)) return false;
        if (excludeIds && excludeIds.has(p.id)) return false;
        if (anonymity && p.anonymity !== anonymity) return false;
        if (cleanCountry && p.country !== cleanCountry) return false;
        return true;
      });
      const nonAvoided =
        avoidMap && avoidMap.size > 0
          ? baseEligible.filter((p) => !avoidMap.has(p.id))
          : baseEligible;
      const allEligible = nonAvoided.length > 0 ? nonAvoided : baseEligible;

      if (allEligible.length === 0) {
        this.triggerBackgroundReplenish();
        this.maybeTriggerLowPoolAlert('Lease pool empty');
        return null;
      }

      // For HTTPS targets with no explicit protocol filter, prefer socks5/https (and confirmed HTTPS proxies) first
      let eligible = allEligible;
      if (preferHttps) {
        const httpsPrimary = allEligible.filter(
          (p) => p.protocol === 'socks5' || p.protocol === 'https'
        );
        if (httpsPrimary.length > 0) {
          eligible = httpsPrimary;
        } else {
          const httpsConfirmed = allEligible.filter((p) => p.supports_https === true);
          if (httpsConfirmed.length > 0) {
            eligible = httpsConfirmed;
          } else {
            const notKnownBroken = allEligible.filter((p) => p.supports_https !== false);
            if (notKnownBroken.length > 0) {
              eligible = notKnownBroken;
            }
          }
        }
      }

      const nowMs = Date.now();
      const weights = eligible.map((p) => {
        let base = 1 / Math.max(25, p.latency_ms);
        if (p.last_leased_at && nowMs - new Date(p.last_leased_at).getTime() < 3000) {
          base *= 0.25;
        }
        return base;
      });
      const totalWeight = weights.reduce((acc, w) => acc + w, 0);
      let r = Math.random() * totalWeight;
      chosen = eligible[eligible.length - 1];
      for (let i = 0; i < eligible.length; i += 1) {
        r -= weights[i];
        if (r <= 0) {
          chosen = eligible[i];
          break;
        }
      }

      if (cleanSession) {
        this.stickySessions.set(cleanSession, {
          proxyId: chosen.id,
          expiresAt: Date.now() + this.sessionTtlSec * 1000,
        });
        while (this.stickySessions.size > 2000) {
          const oldest = this.stickySessions.keys().next().value;
          if (!oldest) break;
          this.stickySessions.delete(oldest);
        }
      }
    }

    chosen.last_leased_at = new Date().toISOString();
    this.totalLeases += 1;

    if (tenantId) {
      const tenant = this.tenantsById.get(tenantId);
      if (tenant) {
        tenant.lease_count += 1;
        tenant.success_count += 1;
        this.persistState(false);
      }
    }

    return {
      proxy_id: chosen.id,
      proxy_url: this.formatProxyUrl(chosen, true),
      protocol: chosen.protocol,
      host: chosen.host,
      port: chosen.port,
      latency_ms: chosen.latency_ms,
      exit_ip: chosen.exit_ip,
      anonymity: chosen.anonymity,
      country: chosen.country,
      supports_https: chosen.supports_https,
      session_id: cleanSession,
      remaining_healthy: this.proxies.size,
    };
  }

  private getActiveCallerAvoidMap(callerKey: string, nowMs = Date.now()): Map<string, number> | null {
    const map = this.callerAvoidedProxies.get(callerKey);
    if (!map) return null;
    for (const [proxyId, expiresAt] of map.entries()) {
      if (expiresAt <= nowMs) {
        map.delete(proxyId);
      }
    }
    if (map.size === 0) {
      this.callerAvoidedProxies.delete(callerKey);
      return null;
    }
    return map;
  }

  private markCallerAvoidedProxy(callerKey: string, proxyId: string, nowMs = Date.now()): void {
    let map = this.callerAvoidedProxies.get(callerKey);
    if (!map) {
      map = new Map<string, number>();
      this.callerAvoidedProxies.set(callerKey, map);
    }
    map.set(proxyId, nowMs + CALLER_AVOID_TTL_MS);
    while (map.size > 500) {
      const oldest = map.keys().next().value;
      if (!oldest) break;
      map.delete(oldest);
    }
    while (this.callerAvoidedProxies.size > 2000) {
      const oldestCaller = this.callerAvoidedProxies.keys().next().value;
      if (!oldestCaller) break;
      this.callerAvoidedProxies.delete(oldestCaller);
    }
  }

  checkEvictReportRateLimit(callerKey: string): { allowed: boolean; retryAfterSec: number } {
    return this.rateLimiter.check(`evict_report:${callerKey}`, EVICT_REPORTS_PER_MIN_LIMIT);
  }

  /**
   * Anti-burn eviction:
   * - Internal health sweeps, manual probes, and master admin calls (`force: true`) evict immediately.
   * - External app/tenant reports place the proxy on THAT caller's temporary avoid list (15m)
   *   and only globally evict when EVICT_QUORUM_REQUIRED (3) DISTINCT callers report the same proxy
   *   failing within EVICT_REPORT_WINDOW_MS (30m).
   */
  reportProxyEviction(
    proxyId: string,
    reason = 'client_reported_failure',
    options?: {
      reporterKey?: string;
      force?: boolean;
      nowMs?: number;
    }
  ): EvictResponse {
    const force = Boolean(options?.force);
    const nowMs = options?.nowMs ?? Date.now();
    const reporterKey = (options?.reporterKey || 'anonymous').trim() || 'anonymous';

    if (force) {
      return this.evictProxy(proxyId, reason);
    }

    // Always let the reporting app avoid this proxy immediately without harming other apps
    this.markCallerAvoidedProxy(reporterKey, proxyId, nowMs);

    if (!this.proxies.has(proxyId)) {
      return {
        evicted: false,
        proxy_id: proxyId,
        quarantined_until: this.quarantine.has(proxyId)
          ? new Date(this.quarantine.get(proxyId) as number).toISOString()
          : null,
        replenish_triggered: false,
        remaining_healthy: this.proxies.size,
        deferred: false,
        reports_count: 0,
        reports_required: EVICT_QUORUM_REQUIRED,
        note: 'Proxy is already removed from the active pool.',
      };
    }

    let reportMap = this.evictionReports.get(proxyId);
    if (!reportMap) {
      reportMap = new Map<string, number>();
      this.evictionReports.set(proxyId, reportMap);
    }
    for (const [key, ts] of reportMap.entries()) {
      if (nowMs - ts >= EVICT_REPORT_WINDOW_MS) {
        reportMap.delete(key);
      }
    }
    reportMap.set(reporterKey, nowMs);
    while (this.evictionReports.size > 2000) {
      const oldestProxy = this.evictionReports.keys().next().value;
      if (!oldestProxy) break;
      this.evictionReports.delete(oldestProxy);
    }

    const reportCount = reportMap.size;
    if (reportCount >= EVICT_QUORUM_REQUIRED) {
      this.evictionReports.delete(proxyId);
      const evicted = this.evictProxy(proxyId, `quorum(${reportCount}):${reason}`);
      return {
        ...evicted,
        deferred: false,
        reports_count: reportCount,
        reports_required: EVICT_QUORUM_REQUIRED,
        note: `Evicted globally after ${reportCount} distinct callers reported failures.`,
      };
    }

    this.recordEvent(
      'evict',
      `Deferred eviction for ${proxyId} (${reportCount}/${EVICT_QUORUM_REQUIRED} reporters)`,
      reason
    );
    return {
      evicted: false,
      proxy_id: proxyId,
      quarantined_until: null,
      replenish_triggered: this.proxies.size < this.minPoolSize ? this.triggerBackgroundReplenish() : false,
      remaining_healthy: this.proxies.size,
      deferred: true,
      reports_count: reportCount,
      reports_required: EVICT_QUORUM_REQUIRED,
      note: `Avoided for your app for 15m; global eviction requires ${EVICT_QUORUM_REQUIRED} distinct callers (${reportCount}/${EVICT_QUORUM_REQUIRED}).`,
    };
  }

  evictProxy(proxyId: string, reason = 'client_reported_failure'): EvictResponse {
    const existed = this.proxies.delete(proxyId);
    this.proxyAuth.delete(proxyId);
    this.evictionReports.delete(proxyId);
    this.relayFailureStreaks.delete(proxyId);
    for (const [sid, binding] of this.stickySessions.entries()) {
      if (binding.proxyId === proxyId) {
        this.stickySessions.delete(sid);
      }
    }
    const until = this.addQuarantine(proxyId);
    if (existed) {
      this.totalEvictions += 1;
    }
    this.persistState();
    this.recordEvent('evict', `Evicted ${proxyId}`, reason);
    const replenishTriggered = this.triggerBackgroundReplenish();
    if (this.proxies.size === 0) {
      this.maybeTriggerLowPoolAlert(`Evicted last proxy (${reason})`);
    }
    return {
      evicted: existed,
      proxy_id: proxyId,
      quarantined_until: until,
      replenish_triggered: replenishTriggered,
      remaining_healthy: this.proxies.size,
    };
  }

  async probeProxy(proxyId: string): Promise<ProbeResponse> {
    const existing = this.proxies.get(proxyId);
    if (!existing) {
      return {
        proxy_id: proxyId,
        alive: false,
        latency_ms: null,
        exit_ip: null,
        anonymity: 'unknown',
        evicted: false,
        error: 'Proxy not found in active pool',
      };
    }

    const creds = this.proxyAuth.get(proxyId);
    const updated = await this.validateCandidate({
      id: existing.id,
      protocol: existing.protocol,
      host: existing.host,
      port: existing.port,
      source: existing.source,
      username: creds?.[0],
      password: creds?.[1],
      country: existing.country,
    });

    if (!updated) {
      this.evictProxy(proxyId, 'manual_probe_failed');
      return {
        proxy_id: proxyId,
        alive: false,
        latency_ms: null,
        exit_ip: null,
        anonymity: 'unknown',
        evicted: true,
        error: 'Timed out or rejected by echo endpoint',
      };
    }

    updated.success_count = existing.success_count + 1;
    updated.last_leased_at = existing.last_leased_at;
    this.proxies.set(proxyId, updated);
    this.persistState();
    this.recordEvent('validate', `Probe passed for ${proxyId}`, `${updated.latency_ms} ms`);

    return {
      proxy_id: proxyId,
      alive: true,
      latency_ms: updated.latency_ms,
      exit_ip: updated.exit_ip,
      anonymity: updated.anonymity,
      evicted: false,
      error: null,
    };
  }

  async importProxies(entries: string[], validateNow = true): Promise<ImportProxiesResponse> {
    const parsedMap = new Map<string, CandidateProxy>();
    for (const line of entries.slice(0, MAX_IMPORT_ENTRIES)) {
      for (const cand of this.parseCandidates(line, 'manual-import')) {
        if (this.enabledProtocols.includes(cand.protocol)) {
          parsedMap.set(cand.id, cand);
          if (parsedMap.size >= MAX_IMPORT_ENTRIES) break;
        }
      }
      if (parsedMap.size >= MAX_IMPORT_ENTRIES) break;
    }

    const parsedList = Array.from(parsedMap.values());
    let added = 0;
    let rejected = 0;

    if (!validateNow) {
      for (const cand of parsedList) {
        if (this.proxies.size >= this.maxPoolSize) {
          rejected += 1;
          continue;
        }
        if (cand.username !== undefined && cand.password !== undefined) {
          this.proxyAuth.set(cand.id, [cand.username, cand.password]);
        }
        this.proxies.set(cand.id, {
          id: cand.id,
          protocol: cand.protocol,
          host: cand.host,
          port: cand.port,
          latency_ms: 500,
          success_count: 1,
          failure_count: 0,
          last_checked_at: new Date().toISOString(),
          last_leased_at: null,
          source: 'manual-import',
          exit_ip: null,
          anonymity: 'unknown',
          country: cand.country ?? null,
          has_auth: Boolean(cand.username && cand.password),
        });
        added += 1;
      }
    } else if (parsedList.length > 0) {
      let idx = 0;
      const workerCount = Math.min(this.maxConcurrency, parsedList.length);
      const workers = Array.from({ length: workerCount }, async () => {
        while (idx < parsedList.length) {
          const current = parsedList[idx];
          idx += 1;
          const rec = await this.validateCandidate(current);
          if (rec && this.proxies.size < this.maxPoolSize) {
            this.proxies.set(rec.id, rec);
            added += 1;
          } else {
            rejected += 1;
          }
        }
      });
      await Promise.all(workers);
    }

    this.persistState();
    this.recordEvent('ingest', `Manual import added ${added} proxies`, `rejected=${rejected}`);
    return { parsed: parsedList.length, added, rejected };
  }

  async relayRequest(
    input: {
      target_url: string;
      method?: string;
      headers?: Record<string, string>;
      body?: string;
      timeout_sec?: number;
      max_attempts?: number;
      protocols?: ProxyProtocol[];
      session_id?: string | null;
      anonymity?: AnonymityLevel | null;
      country?: string | null;
      include_body?: boolean;
      max_body_bytes?: number;
      retry_on_status?: number[];
    },
    tenantId?: string | null
  ): Promise<RelayResponse> {
    await validateOutboundUrl(input.target_url, this.allowPrivateRelay);
    const method = (input.method || 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'POST' && method !== 'HEAD') {
      throw new Error('Unsupported HTTP method; only GET, POST, and HEAD are allowed');
    }
    if (input.body && Buffer.byteLength(input.body, 'utf8') > MAX_RELAY_BODY_BYTES) {
      throw new Error(`Request body exceeds ${MAX_RELAY_BODY_BYTES} byte limit`);
    }
    const safeHeaders = sanitizeRelayHeaders(input.headers);

    this.totalRelays += 1;
    if (tenantId) {
      const tenant = this.tenantsById.get(tenantId);
      if (tenant) tenant.relay_count += 1;
    }

    const maxAttempts = Math.min(5, Math.max(1, input.max_attempts ?? 2));
    const timeoutMs = Math.min(15000, Math.max(1000, Math.round((input.timeout_sec ?? 5) * 1000)));
    const isHttpsTarget = input.target_url.trim().toLowerCase().startsWith('https://');
    const wantsFullBody = Boolean(input.include_body) || input.max_body_bytes !== undefined;
    const requestedMaxBody =
      typeof input.max_body_bytes === 'number' && Number.isFinite(input.max_body_bytes)
        ? Math.floor(input.max_body_bytes)
        : MAX_RELAY_RESPONSE_BODY_BYTES;
    const effectiveMaxBodyBytes = Math.min(
      MAX_RELAY_RESPONSE_BODY_BYTES,
      Math.max(1, requestedMaxBody)
    );
    const maxResponseBytes = wantsFullBody
      ? effectiveMaxBodyBytes + 32768
      : DEFAULT_SOCKET_READ_BYTES;

    const retryStatusSet = new Set<number>();
    if (Array.isArray(input.retry_on_status)) {
      for (const code of input.retry_on_status.slice(0, 20)) {
        const n = Number(code);
        if (Number.isInteger(n) && n >= 100 && n <= 599) {
          retryStatusSet.add(n);
        }
      }
    }

    const tried = new Set<string>();
    const evictedProxies: string[] = [];
    let lastError = 'No healthy proxies available';
    let lastRetryableResponse: RelayResponse | null = null;

    const buildRelayResponse = (
      res: {
        statusCode: number;
        headers: Record<string, string>;
        body: string;
        latencyMs: number;
      },
      leaseId: string,
      attempt: number
    ): RelayResponse => {
      const response: RelayResponse = {
        status_code: res.statusCode,
        proxy_id: leaseId,
        proxy_url: leaseId,
        latency_ms: res.latencyMs,
        attempts: attempt,
        evicted_proxies: [...evictedProxies],
        headers: res.headers,
        body_preview: res.body.slice(0, 1500),
      };
      if (wantsFullBody) {
        const sliced = truncateUtf8ToBytes(res.body, effectiveMaxBodyBytes);
        response.body = sliced.value;
        response.body_truncated = sliced.truncated;
      }
      return response;
    };

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const lease = this.leaseProxy(input.protocols, tried, undefined, {
        sessionId: input.session_id,
        anonymity: input.anonymity,
        country: input.country,
        preferHttps: isHttpsTarget && (!input.protocols || input.protocols.length === 0),
      });
      if (!lease) break;
      tried.add(lease.proxy_id);
      const creds = this.proxyAuth.get(lease.proxy_id);

      try {
        const res = await performProxiedHttpRequest({
          protocol: lease.protocol,
          proxyHost: lease.host,
          proxyPort: lease.port,
          proxyUsername: creds?.[0],
          proxyPassword: creds?.[1],
          targetUrl: input.target_url,
          method,
          headers: safeHeaders,
          body: input.body,
          timeoutMs,
          maxResponseBytes,
        });

        // Mark proxy as confirmed HTTPS-capable when an https:// relay succeeds
        if (isHttpsTarget) {
          const rec = this.proxies.get(lease.proxy_id);
          if (rec && rec.supports_https !== true) {
            rec.supports_https = true;
          }
        }

        // Optional status-code retry (e.g. WAF 403/429/503): rotate to another proxy WITHOUT evicting
        if (retryStatusSet.has(res.statusCode) && attempt < maxAttempts) {
          lastRetryableResponse = buildRelayResponse(res, lease.proxy_id, attempt);
          this.recordEvent(
            'relay',
            `Rotating after HTTP ${res.statusCode} via ${lease.proxy_id}`,
            `attempt=${attempt}/${maxAttempts}`
          );
          continue;
        }

        this.relayFailureStreaks.delete(lease.proxy_id);
        this.successfulRelays += 1;
        if (tenantId) {
          const tenant = this.tenantsById.get(tenantId);
          if (tenant) {
            tenant.success_count += 1;
            this.persistState(false);
          }
        }
        this.recordEvent(
          'relay',
          `Relayed ${input.method || 'GET'} via ${lease.proxy_id}`,
          `HTTP ${res.statusCode}`
        );
        return buildRelayResponse(res, lease.proxy_id, attempt);
      } catch (err) {
        lastError = err instanceof Error ? err.message : 'Relay failure';
        const rec = this.proxies.get(lease.proxy_id);
        if (isHttpsTarget && lease.protocol === 'http') {
          if (rec) {
            rec.supports_https = false;
            if (rec.success_count > 0) {
              // Keep healthy HTTP proxies in the pool for HTTP targets instead of evicting globally
              this.recordEvent(
                'relay',
                `Skipped HTTP proxy ${lease.proxy_id} for HTTPS target`,
                lastError.slice(0, 60)
              );
              continue;
            }
          }
        }
        const streak = (this.relayFailureStreaks.get(lease.proxy_id) ?? 0) + 1;
        this.relayFailureStreaks.set(lease.proxy_id, streak);
        const isProvenHealthy = Boolean(rec && rec.success_count >= 2);
        if (isProvenHealthy && streak < RELAY_FAILURE_THRESHOLD) {
          this.recordEvent(
            'relay',
            `Transient failure on healthy proxy ${lease.proxy_id} (${streak}/${RELAY_FAILURE_THRESHOLD})`,
            lastError.slice(0, 60)
          );
          continue;
        }
        this.evictProxy(lease.proxy_id, `relay_failed:${lastError.slice(0, 60)}`);
        evictedProxies.push(lease.proxy_id);
      }
    }

    if (lastRetryableResponse) {
      return lastRetryableResponse;
    }

    throw new Error(lastError);
  }
}

const globalForPool = globalThis as unknown as { __ipcrazePoolEngine?: ProxyPoolEngine };

export function getPoolEngine(): ProxyPoolEngine {
  if (!globalForPool.__ipcrazePoolEngine) {
    globalForPool.__ipcrazePoolEngine = new ProxyPoolEngine();
  }
  return globalForPool.__ipcrazePoolEngine;
}
