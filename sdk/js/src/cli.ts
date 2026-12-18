#!/usr/bin/env node
import { createIPcrazeClient } from './client.js';
import { IPcrazeError } from './errors.js';
import type { AnonymityLevel, ProxyProtocol } from './types.js';

interface ParsedArgs {
  positional: string[];
  flags: Record<string, string | boolean>;
}

function parseArgs(argv: string[]): ParsedArgs {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const eqIdx = arg.indexOf('=');
      if (eqIdx !== -1) {
        flags[arg.slice(2, eqIdx)] = arg.slice(eqIdx + 1);
      } else {
        const key = arg.slice(2);
        const next = argv[i + 1];
        if (next && !next.startsWith('--')) {
          flags[key] = next;
          i += 1;
        } else {
          flags[key] = true;
        }
      }
    } else if (arg === '-h') {
      flags.help = true;
    } else {
      positional.push(arg);
    }
  }

  return { positional, flags };
}

function getStringFlag(flags: Record<string, string | boolean>, name: string): string | undefined {
  const val = flags[name];
  return typeof val === 'string' && val.trim() ? val.trim() : undefined;
}

function printHelp(): void {
  console.log(`ipcraze — Zero-dependency CLI & SDK for IPcraze rotating proxy pools

Usage:
  ipcraze <command> [options]

Commands:
  health                     Check backend health status
  pool                       Show pool metrics and visible proxies
  lease                      Lease a healthy proxy from the pool
  evict <proxy_id>           Quarantine a failing proxy
  probe <proxy_id>           Probe a specific proxy for liveness
  relay <url>                Relay an HTTP/HTTPS request through the pool
  keys list                  List active/revoked API keys
  keys create <label>        Mint a new labeled API key
  keys revoke <key_id>       Revoke an existing API key

Global Options:
  --base <url>               API base URL (env: IPCRAZE_API_BASE)
  --key <token>              Bearer API key (env: IPCRAZE_API_KEY)
  --help, -h                 Show this help

Lease / Relay Options:
  --protocol <list>          Comma-separated protocols (e.g. socks5,https,http)
  --country <iso2>           Two-letter country code (e.g. US, DE)
  --anonymity <level>        elite | anonymous | transparent
  --session <id>             Sticky session identifier
  --https                    Prefer HTTPS-capable proxies (lease)
  --method <verb>            HTTP method for relay (default: GET)
  --body <string>            Request body for relay
  --retry-on <codes>         Comma-separated status codes to rotate on (e.g. 403,429,503)
  --raw                      Print only the decoded response body for relay
`);
}

async function main(): Promise<void> {
  const { positional, flags } = parseArgs(process.argv.slice(2));
  const [command, subcommand, third] = positional;

  if (!command || flags.help) {
    printHelp();
    return;
  }

  const client = createIPcrazeClient({
    apiBase: getStringFlag(flags, 'base'),
    apiKey: getStringFlag(flags, 'key'),
  });

  const protocolRaw = getStringFlag(flags, 'protocol');
  const protocols = protocolRaw
    ? (protocolRaw
        .split(',')
        .map((p) => p.trim().toLowerCase())
        .filter(Boolean) as ProxyProtocol[])
    : undefined;

  const country = getStringFlag(flags, 'country');
  const anonymity = getStringFlag(flags, 'anonymity') as AnonymityLevel | undefined;
  const session_id = getStringFlag(flags, 'session');

  switch (command) {
    case 'health': {
      const res = await client.health();
      console.log(JSON.stringify(res, null, 2));
      return;
    }

    case 'pool': {
      const res = await client.pool();
      console.log(
        JSON.stringify(
          {
            runtime: res.runtime,
            viewer: res.viewer,
            metrics: res.metrics,
            visible_proxies: res.proxies.length,
          },
          null,
          2
        )
      );
      return;
    }

    case 'lease': {
      const res = await client.lease({
        protocols,
        country,
        anonymity,
        session_id,
        prefer_https: Boolean(flags.https),
      });
      console.log(JSON.stringify(res, null, 2));
      return;
    }

    case 'evict': {
      if (!subcommand) {
        console.error('Usage: ipcraze evict <proxy_id> [--reason "..."]');
        process.exitCode = 1;
        return;
      }
      const res = await client.evict(subcommand, getStringFlag(flags, 'reason'));
      console.log(JSON.stringify(res, null, 2));
      return;
    }

    case 'probe': {
      if (!subcommand) {
        console.error('Usage: ipcraze probe <proxy_id>');
        process.exitCode = 1;
        return;
      }
      const res = await client.probe(subcommand);
      console.log(JSON.stringify(res, null, 2));
      return;
    }

    case 'relay': {
      if (!subcommand) {
        console.error('Usage: ipcraze relay <url> [--method GET] [--raw]');
        process.exitCode = 1;
        return;
      }
      const retryRaw = getStringFlag(flags, 'retry-on');
      const retry_on_status = retryRaw
        ? retryRaw
            .split(',')
            .map((code) => Number(code.trim()))
            .filter((n) => Number.isInteger(n) && n >= 100 && n <= 599)
        : undefined;

      const res = await client.relay(subcommand, {
        method: getStringFlag(flags, 'method') || 'GET',
        body: getStringFlag(flags, 'body'),
        protocols,
        country,
        anonymity,
        session_id,
        include_body: true,
        retry_on_status,
      });

      if (flags.raw) {
        process.stdout.write(res.body ?? res.body_preview);
      } else {
        console.log(JSON.stringify(res, null, 2));
      }
      return;
    }

    case 'keys': {
      if (subcommand === 'list') {
        const res = await client.keys.list(getStringFlag(flags, 'tenant'));
        console.log(JSON.stringify(res, null, 2));
        return;
      }
      if (subcommand === 'create') {
        const label = third || getStringFlag(flags, 'label') || 'CLI Key';
        const res = await client.keys.create(label, getStringFlag(flags, 'tenant'));
        console.log(JSON.stringify(res, null, 2));
        return;
      }
      if (subcommand === 'revoke') {
        if (!third) {
          console.error('Usage: ipcraze keys revoke <key_id>');
          process.exitCode = 1;
          return;
        }
        const res = await client.keys.revoke(third, getStringFlag(flags, 'tenant'));
        console.log(JSON.stringify(res, null, 2));
        return;
      }
      console.error('Usage: ipcraze keys <list|create|revoke>');
      process.exitCode = 1;
      return;
    }

    default:
      console.error(`Unknown command: ${command}`);
      printHelp();
      process.exitCode = 1;
  }
}

main().catch((err: unknown) => {
  if (err instanceof IPcrazeError) {
    console.error(
      JSON.stringify(
        {
          error: err.name,
          status: err.status,
          endpoint: err.endpoint,
          detail: err.detail,
          retry_after_sec: err.retryAfterSec,
        },
        null,
        2
      )
    );
  } else {
    console.error(err instanceof Error ? err.message : String(err));
  }
  process.exitCode = 1;
});
