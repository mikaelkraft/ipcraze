export interface KeepAwakeStatus {
  enabled: boolean;
  target_url: string | null;
  interval_sec: number;
  last_ping_at: string | null;
  last_status: number | null;
  last_error: string | null;
  ping_count: number;
}

interface KeepAwakeRuntime {
  started: boolean;
  timer: ReturnType<typeof setInterval> | null;
  targetUrl: string | null;
  intervalSec: number;
  lastPingAt: string | null;
  lastStatus: number | null;
  lastError: string | null;
  pingCount: number;
}

const globalForKeepAwake = globalThis as unknown as { __ipcrazeKeepAwake?: KeepAwakeRuntime };

function getRuntime(): KeepAwakeRuntime {
  if (!globalForKeepAwake.__ipcrazeKeepAwake) {
    globalForKeepAwake.__ipcrazeKeepAwake = {
      started: false,
      timer: null,
      targetUrl: null,
      intervalSec: 600,
      lastPingAt: null,
      lastStatus: null,
      lastError: null,
      pingCount: 0,
    };
  }
  return globalForKeepAwake.__ipcrazeKeepAwake;
}

function resolveKeepAwakeBaseUrl(): string | null {
  const raw =
    process.env.KEEP_AWAKE_URL?.trim() ||
    process.env.RENDER_EXTERNAL_URL?.trim() ||
    process.env.APP_URL?.trim() ||
    '';
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    // Never self-ping localhost in production
    if (
      process.env.NODE_ENV === 'production' &&
      (u.hostname === 'localhost' || u.hostname === '127.0.0.1')
    ) {
      return null;
    }
    return u.origin;
  } catch {
    return null;
  }
}

export function ensureKeepAwakeStarted(): void {
  const rt = getRuntime();
  if (rt.started) return;

  const isBuildPhase = process.env.NEXT_PHASE === 'phase-production-build';
  if (isBuildPhase || process.env.NODE_ENV === 'test') return;

  const explicitFlag = process.env.KEEP_AWAKE_ENABLED?.trim().toLowerCase();
  const isRender = Boolean(process.env.RENDER || process.env.RENDER_EXTERNAL_URL);
  const enabled = explicitFlag === 'true' || (explicitFlag !== 'false' && isRender);
  if (!enabled) return;

  const baseUrl = resolveKeepAwakeBaseUrl();
  if (!baseUrl) return;

  const intervalSec = Math.min(
    840,
    Math.max(120, Number(process.env.KEEP_AWAKE_INTERVAL_SEC || 600) || 600)
  );
  const targetUrl = `${baseUrl}/api/health`;

  rt.started = true;
  rt.targetUrl = targetUrl;
  rt.intervalSec = intervalSec;

  const ping = async () => {
    try {
      const res = await fetch(targetUrl, {
        method: 'GET',
        headers: {
          'User-Agent': 'ipcraze-keepawake/1.0',
          'Cache-Control': 'no-cache',
        },
        signal: AbortSignal.timeout(12_000),
      });
      rt.lastPingAt = new Date().toISOString();
      rt.lastStatus = res.status;
      rt.lastError = res.ok ? null : `HTTP ${res.status}`;
      rt.pingCount += 1;
    } catch (err) {
      rt.lastPingAt = new Date().toISOString();
      rt.lastStatus = null;
      rt.lastError = err instanceof Error ? err.message : 'Keep-awake ping failed';
    }
  };

  rt.timer = setInterval(() => {
    void ping();
  }, intervalSec * 1000);

  if (typeof rt.timer.unref === 'function') {
    rt.timer.unref();
  }
}

export function getKeepAwakeStatus(): KeepAwakeStatus {
  const rt = getRuntime();
  return {
    enabled: rt.started,
    target_url: rt.targetUrl,
    interval_sec: rt.intervalSec,
    last_ping_at: rt.lastPingAt,
    last_status: rt.lastStatus,
    last_error: rt.lastError,
    ping_count: rt.pingCount,
  };
}
