export interface NeonFunctionsStatus {
  configured: boolean;
  branch: string | null;
  branch_id: string | null;
  hello_url: string | null;
}

export function getNeonFunctionUrl(slug = 'hello'): string | null {
  const branchId = (process.env.NEON_BRANCH_ID || '').trim();
  const hostSuffix = (process.env.NEON_FUNCTION_HOST_SUFFIX || '').trim().replace(/^\.+/, '');
  if (!branchId || !hostSuffix) return null;
  return `https://${branchId}-${slug}.${hostSuffix}`;
}

export function getNeonFunctionsStatus(): NeonFunctionsStatus {
  const helloUrl = getNeonFunctionUrl('hello');
  return {
    configured: Boolean(helloUrl),
    branch: (process.env.NEON_BRANCH || '').trim() || null,
    branch_id: (process.env.NEON_BRANCH_ID || '').trim() || null,
    hello_url: helloUrl,
  };
}

export async function invokeNeonHelloFunction(
  mode: 'status' | 'ping' = 'status'
): Promise<{
  ok: boolean;
  status: number;
  url: string | null;
  data: unknown;
  error: string | null;
}> {
  const baseUrl = getNeonFunctionUrl('hello');
  if (!baseUrl) {
    return {
      ok: false,
      status: 0,
      url: null,
      data: null,
      error: 'NEON_BRANCH_ID and NEON_FUNCTION_HOST_SUFFIX are not configured.',
    };
  }

  const target = mode === 'ping' ? `${baseUrl}/ping` : `${baseUrl}/`;
  try {
    const res = await fetch(target, {
      method: mode === 'ping' ? 'POST' : 'GET',
      headers: mode === 'ping' ? { 'Content-Type': 'application/json' } : undefined,
      body:
        mode === 'ping'
          ? JSON.stringify({
              message: 'IPcraze Control Plane -> Neon Function ping',
              detail: `ts=${new Date().toISOString()}`,
            })
          : undefined,
      signal: AbortSignal.timeout(15_000),
    });
    const data = await res.json().catch(() => null);
    return {
      ok: res.ok,
      status: res.status,
      url: target,
      data,
      error: res.ok ? null : `Neon Function returned HTTP ${res.status}`,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      url: target,
      data: null,
      error: err instanceof Error ? err.message : 'Unable to reach Neon Function',
    };
  }
}
