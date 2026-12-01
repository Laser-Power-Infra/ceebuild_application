// Power BI access token (Azure AD / Entra ID). Server environment only – never in the repo, a log or a
// prompt:
//   Service principal (preferred, client-credentials grant):
//     POWERBI_TENANT_ID, POWERBI_CLIENT_ID, POWERBI_CLIENT_SECRET
//   Delegated (fallback when IT cannot create a service principal, refresh-token grant):
//     POWERBI_CLIENT_ID, POWERBI_REFRESH_TOKEN [, POWERBI_TENANT_ID (default "organizations"),
//     POWERBI_CLIENT_SECRET when the app registration is a confidential client]
//   POWERBI_AUTH_MODE = service_principal | delegated forces one mode (default: service principal when
//   tenant + secret are set, else delegated when a refresh token is set).
// Scope: https://analysis.windows.net/powerbi/api/.default

export const POWERBI_SCOPE = 'https://analysis.windows.net/powerbi/api/.default';
export const NOT_CONFIGURED = 'Power BI access not configured';

export type PbiErrorCode = 'NOT_CONFIGURED' | 'AUTH' | 'ACCESS' | 'THROTTLED' | 'QUERY' | 'LIMIT' | 'HTTP' | 'CANNOT_PAGE';

export class PowerBiError extends Error {
  constructor(
    message: string,
    public code: PbiErrorCode,
    public status?: number,
  ) {
    super(message);
    this.name = 'PowerBiError';
  }
}

export type AuthMode = 'service_principal' | 'delegated';
export interface AuthConfig {
  mode: AuthMode;
  tenant: string;
  clientId: string;
  clientSecret?: string;
  refreshToken?: string;
}

const val = (env: NodeJS.ProcessEnv, k: string) => (env[k] || '').replace(/^["']|["']$/g, '').trim();

/** Which env vars are missing for each mode (names only, never values). */
export function authStatus(env: NodeJS.ProcessEnv = process.env): { configured: boolean; mode: AuthMode | null; missing: string[] } {
  const cfg = authConfig(env);
  if (cfg) return { configured: true, mode: cfg.mode, missing: [] };
  const forced = val(env, 'POWERBI_AUTH_MODE');
  const need = forced === 'delegated' ? ['POWERBI_CLIENT_ID', 'POWERBI_REFRESH_TOKEN'] : ['POWERBI_TENANT_ID', 'POWERBI_CLIENT_ID', 'POWERBI_CLIENT_SECRET'];
  return { configured: false, mode: null, missing: need.filter((k) => !val(env, k)) };
}

export function authConfig(env: NodeJS.ProcessEnv = process.env): AuthConfig | null {
  const tenant = val(env, 'POWERBI_TENANT_ID');
  const clientId = val(env, 'POWERBI_CLIENT_ID');
  const clientSecret = val(env, 'POWERBI_CLIENT_SECRET');
  const refreshToken = val(env, 'POWERBI_REFRESH_TOKEN');
  const forced = val(env, 'POWERBI_AUTH_MODE');
  const sp = !!(tenant && clientId && clientSecret);
  const del = !!(clientId && refreshToken);
  if ((forced === 'service_principal' || (!forced && sp)) && sp) return { mode: 'service_principal', tenant, clientId, clientSecret };
  if ((forced === 'delegated' || (!forced && !sp)) && del) return { mode: 'delegated', tenant: tenant || 'organizations', clientId, refreshToken, clientSecret: clientSecret || undefined };
  return null;
}

export const powerBiConfigured = (env: NodeJS.ProcessEnv = process.env) => authConfig(env) !== null;

let cached: { key: string; token: string; until: number } | null = null;
/** For tests. */
export const resetTokenCache = () => {
  cached = null;
};

export interface TokenDeps {
  fetch?: typeof fetch;
  env?: NodeJS.ProcessEnv;
  now?: () => number;
}

/** Access token for the Power BI REST API (cached until 2 minutes before expiry). */
export async function getAccessToken(deps: TokenDeps = {}): Promise<string> {
  const env = deps.env ?? process.env;
  const now = deps.now ?? Date.now;
  const f = deps.fetch ?? fetch;
  const cfg = authConfig(env);
  if (!cfg) {
    const st = authStatus(env);
    throw new PowerBiError(
      `${NOT_CONFIGURED}: set ${st.missing.join(', ') || 'POWERBI_TENANT_ID, POWERBI_CLIENT_ID, POWERBI_CLIENT_SECRET'} on the server (service principal), or POWERBI_CLIENT_ID + POWERBI_REFRESH_TOKEN (delegated). See docs/S11_POWERBI.md.`,
      'NOT_CONFIGURED',
    );
  }
  const key = `${cfg.mode}|${cfg.tenant}|${cfg.clientId}`;
  if (cached && cached.key === key && cached.until > now() + 120_000) return cached.token;

  const body = new URLSearchParams({ client_id: cfg.clientId });
  if (cfg.mode === 'service_principal') {
    body.set('grant_type', 'client_credentials');
    body.set('client_secret', cfg.clientSecret!);
    body.set('scope', POWERBI_SCOPE);
  } else {
    body.set('grant_type', 'refresh_token');
    body.set('refresh_token', cfg.refreshToken!);
    body.set('scope', `${POWERBI_SCOPE} offline_access`);
    if (cfg.clientSecret) body.set('client_secret', cfg.clientSecret);
  }
  let res: Response;
  try {
    res = await f(`https://login.microsoftonline.com/${encodeURIComponent(cfg.tenant)}/oauth2/v2.0/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
  } catch (e) {
    throw new PowerBiError(`Power BI sign-in failed: Microsoft login not reachable (${(e as Error).message.slice(0, 120)})`, 'AUTH');
  }
  const j = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string; error_description?: string; refresh_token?: string };
  if (!res.ok || !j.access_token) {
    // error_description never contains the secret; keep only its first line (AADSTS code + text).
    const why = `${j.error ?? res.status}${j.error_description ? `: ${j.error_description.split(/\r?\n/)[0].slice(0, 240)}` : ''}`;
    throw new PowerBiError(`Power BI sign-in failed (${cfg.mode === 'service_principal' ? 'service principal' : 'delegated refresh token'}) – ${why}`, 'AUTH', res.status);
  }
  cached = { key, token: j.access_token, until: now() + (j.expires_in ?? 3600) * 1000 };
  return j.access_token;
}
