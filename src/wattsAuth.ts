import axios, { AxiosResponse } from 'axios';
import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { Logger } from 'homebridge';
import { REQUEST_TIMEOUT_MS } from './settings.js';

/**
 * Login for the Watts Home service.
 *
 * Watts uses Azure AD B2C. The mobile app signs in through B2C's hosted web page using
 * OAuth2 Authorization Code + PKCE. This class does the same thing the page does, so the
 * user only has to provide their email and password:
 *
 *   1. GET  /authorize                  -> HTML sign-in page (+ CSRF cookie, transaction id)
 *   2. POST /SelfAsserted               -> submit email + password
 *   3. GET  /api/<page>/confirmed       -> 302 to msal<client_id>://auth?code=...
 *   4. POST /token (authorization_code) -> access token + refresh token
 *
 * After that only the refresh token is used (and persisted), so the password is only
 * sent again if the refresh token has expired or been revoked.
 */

export const DEFAULT_CLIENT_ID = 'c832c38c-ce70-4ebc-83b6-b4548083ac90';

const LOGIN_HOST = 'https://login.watts.io';
// Watts changed this from B2C_1A_UnifiedSignUpOrSignIn (2024) to the Residential policy.
/** Watts has renamed this before; it can be overridden with `authPolicy` in the config. */
export const DEFAULT_AUTH_POLICY = 'B2C_1A_Residential_UnifiedSignUpOrSignIn';
const TENANT = '/tfp/wattsb2cap02.onmicrosoft.com';
const SCOPE = 'https://wattsb2cap02.onmicrosoft.com/wattsapiresi/manage offline_access openid profile';
const BROWSER_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_6_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
const MAX_REDIRECTS = 10;
/** Refresh slightly early so a token never expires mid-request. */
const EXPIRY_MARGIN_MS = 60_000;

export class WattsAuthError extends Error {
  constructor(message: string, public readonly cause?: unknown) {
    super(message);
    this.name = 'WattsAuthError';
  }
}

/** Watts refused the email or password. Trying again with the same ones could lock the account. */
export class WattsCredentialsError extends WattsAuthError {}

/** A log-safe description of an error. Never log raw axios errors: they contain request bodies and headers. */
export function describeError(error: unknown): string {
  if (axios.isAxiosError(error)) {
    const status = error.response?.status;
    const data = error.response?.data;
    const detail = typeof data === 'object' && data !== null
      ? (data.error_description ?? data.error ?? data.message ?? '')
      : '';
    return `HTTP ${status ?? 'no response'} ${error.code ?? ''} ${String(detail).split('\n')[0]}`.trim();
  }
  return error instanceof Error ? error.message : String(error);
}

// ---------------------------------------------------------------------------------------
// Pure helpers (exported so they can be tested without network access)
// ---------------------------------------------------------------------------------------

export interface B2CSettings {
  csrf: string;
  transId: string;
  api: string;
  tenant: string;
  policy: string;
}

/** Return the balanced `{...}` starting at `start`, honouring JSON strings. */
function readBalancedObject(text: string, start: number): string | null {
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (ch === '\\') {
        i++;
      } else if (ch === '"') {
        inString = false;
      }
    } else if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) {
        return text.slice(start, i + 1);
      }
    }
  }
  return null;
}

/** Extract the `var SETTINGS = {...}` object B2C embeds in every page. */
export function parseSettings(html: string): B2CSettings {
  const marker = /var\s+SETTINGS\s*=\s*\{/.exec(html);
  if (!marker) {
    throw new WattsAuthError('The Watts sign-in page did not contain the expected SETTINGS block. The page layout may have changed.');
  }
  const start = marker.index + marker[0].length - 1;
  const raw = readBalancedObject(html, start);
  if (!raw) {
    throw new WattsAuthError('Could not read the SETTINGS block on the Watts sign-in page.');
  }
  let settings: Record<string, unknown>;
  try {
    settings = JSON.parse(raw);
  } catch (error) {
    throw new WattsAuthError('The SETTINGS block on the Watts sign-in page was not valid JSON.', error);
  }
  const hosts = (settings.hosts ?? {}) as Record<string, unknown>;
  const result: B2CSettings = {
    csrf: String(settings.csrf ?? ''),
    transId: String(settings.transId ?? ''),
    api: String(settings.api ?? ''),
    tenant: String(hosts.tenant ?? TENANT),
    policy: String(hosts.policy ?? DEFAULT_AUTH_POLICY),
  };
  for (const key of ['csrf', 'transId', 'api'] as const) {
    if (!result[key]) {
      throw new WattsAuthError(`The Watts sign-in page was missing "${key}". The page layout may have changed.`);
    }
  }
  return result;
}

/**
 * Work out the form field names for the email and password boxes by looking at the page's
 * <input> elements, falling back to B2C's usual names.
 */
export function parseCredentialFields(html: string): { userField: string; passwordField: string } {
  const inputs = [...html.matchAll(/<input\b[^>]*>/gi)].map(match => match[0]);
  const attr = (tag: string, name: string) => new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, 'i').exec(tag)?.[1];

  let userField = 'signInName';
  let passwordField = 'password';
  let foundUser = false;
  for (const tag of inputs) {
    const type = (attr(tag, 'type') ?? 'text').toLowerCase();
    const name = attr(tag, 'name') ?? attr(tag, 'id');
    if (!name) {
      continue;
    }
    if (type === 'password') {
      passwordField = name;
    } else if (!foundUser && (type === 'email' || type === 'text')) {
      // The first text/email input is the sign-in name.
      userField = name;
      foundUser = true;
    }
  }
  return { userField, passwordField };
}

/** Pull `code` out of the app redirect (`msal<client_id>://auth?code=...&state=...`). */
export function parseRedirect(location: string, expectedState: string): string {
  let url: URL;
  try {
    url = new URL(location);
  } catch (error) {
    throw new WattsAuthError(`Unexpected redirect from Watts: ${location.slice(0, 80)}`, error);
  }
  const error = url.searchParams.get('error');
  if (error) {
    throw new WattsAuthError(`Watts rejected the login: ${error} ${url.searchParams.get('error_description') ?? ''}`.trim());
  }
  const code = url.searchParams.get('code');
  if (!code) {
    throw new WattsAuthError('The Watts redirect did not include an authorization code.');
  }
  if (url.searchParams.get('state') !== expectedState) {
    throw new WattsAuthError('The Watts redirect had an unexpected "state" value; aborting for safety.');
  }
  return code;
}

export function createPkcePair(): { verifier: string; challenge: string } {
  const verifier = randomBytes(64).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

/** Tiny cookie jar: one host, name=value only. */
class CookieJar {
  private readonly cookies = new Map<string, string>();

  store(response: AxiosResponse) {
    const header = response.headers['set-cookie'];
    for (const line of Array.isArray(header) ? header : []) {
      const [pair] = line.split(';');
      const eq = pair.indexOf('=');
      if (eq > 0) {
        const name = pair.slice(0, eq).trim();
        const value = pair.slice(eq + 1).trim();
        if (value === '' || /;\s*expires=Thu, 01 Jan 1970/i.test(line)) {
          this.cookies.delete(name);
        } else {
          this.cookies.set(name, value);
        }
      }
    }
  }

  header(): string {
    return [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
  }
}

// ---------------------------------------------------------------------------------------
// Token manager
// ---------------------------------------------------------------------------------------

interface StoredAuth {
  email: string;
  refreshToken: string;
}

interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in: number | string;
}

export class WattsAuth {
  private accessToken: string | null = null;
  private tokenExpiresAt = 0;
  private refreshToken: string | null = null;
  private inFlight: Promise<string> | null = null;
  private rejected: WattsCredentialsError | null = null;

  constructor(
    private readonly email: string,
    private readonly password: string,
    private readonly storageFile: string,
    private readonly log: Logger,
    private readonly clientId: string = DEFAULT_CLIENT_ID,
    /** Optional refresh token from the old (sniffed) config, used only if nothing is stored yet. */
    legacyRefreshToken?: string,
    private readonly policy: string = DEFAULT_AUTH_POLICY,
  ) {
    this.refreshToken = this.loadStored() ?? legacyRefreshToken ?? null;
  }

  /** The password is sent under this host, which is deliberately not configurable. */
  private endpoint(action: 'authorize' | 'token') {
    return `${LOGIN_HOST}${TENANT}/${this.policy}/oauth2/v2.0/${action}`;
  }

  private get redirectUri() {
    return `msal${this.clientId}://auth`;
  }

  /** A valid access token, logging in or refreshing as needed. */
  getAccessToken(): Promise<string> {
    if (this.accessToken && Date.now() < this.tokenExpiresAt - EXPIRY_MARGIN_MS) {
      return Promise.resolve(this.accessToken);
    }
    // Share one login/refresh between concurrent callers.
    this.inFlight ??= this.obtainToken().finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  private async obtainToken(): Promise<string> {
    if (this.refreshToken) {
      try {
        await this.refresh();
        return this.accessToken!;
      } catch (error) {
        this.log.warn(`Refresh token was not accepted (${describeError(error)}); signing in with email and password.`);
        this.refreshToken = null;
      }
    }
    // The configuration is only re-read on restart, so a refused password is never sent again before then.
    if (this.rejected) {
      throw this.rejected;
    }
    try {
      await this.signIn();
    } catch (error) {
      if (error instanceof WattsCredentialsError) {
        this.rejected = error;
      }
      throw error;
    }
    return this.accessToken!;
  }

  private async refresh() {
    const response = await axios.post<TokenResponse>(this.endpoint('token'), new URLSearchParams({
      client_id: this.clientId,
      scope: SCOPE,
      grant_type: 'refresh_token',
      refresh_token: this.refreshToken!,
    }), {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      timeout: REQUEST_TIMEOUT_MS,
    });
    this.applyTokens(response.data);
  }

  private applyTokens(data: TokenResponse) {
    if (!data.access_token) {
      throw new WattsAuthError('Watts returned no access token.');
    }
    this.accessToken = data.access_token;
    this.tokenExpiresAt = Date.now() + Number(data.expires_in) * 1000;
    if (data.refresh_token) {
      this.refreshToken = data.refresh_token;
      this.persist();
    }
  }

  // ----- persistence -----

  private loadStored(): string | null {
    try {
      if (!existsSync(this.storageFile)) {
        return null;
      }
      const stored = JSON.parse(readFileSync(this.storageFile, 'utf8')) as StoredAuth;
      // A different account in the config means the stored token is not ours.
      return stored.email === this.email.toLowerCase() && stored.refreshToken ? stored.refreshToken : null;
    } catch {
      return null;
    }
  }

  private persist() {
    try {
      mkdirSync(dirname(this.storageFile), { recursive: true });
      const stored: StoredAuth = { email: this.email.toLowerCase(), refreshToken: this.refreshToken! };
      writeFileSync(this.storageFile, JSON.stringify(stored), { mode: 0o600 });
      chmodSync(this.storageFile, 0o600);
    } catch (error) {
      this.log.warn(`Could not save the Watts refresh token (${describeError(error)}); it will be re-created on next start.`);
    }
  }

  // ----- the sign-in flow -----

  private async signIn() {
    this.log.info('Signing in to Watts Home...');
    const jar = new CookieJar();
    const { verifier, challenge } = createPkcePair();
    const state = randomBytes(16).toString('hex');

    const authorize = new URL(this.endpoint('authorize'));
    authorize.search = new URLSearchParams({
      scope: SCOPE,
      response_type: 'code',
      client_id: this.clientId,
      redirect_uri: this.redirectUri,
      prompt: 'login',
      code_challenge: challenge,
      code_challenge_method: 'S256',
      state,
    }).toString();

    // 1. Load the sign-in page, following redirects, keeping cookies.
    const page = await this.request(jar, 'GET', authorize.toString());
    const html = String(page.data);
    const settings = parseSettings(html);
    const fields = parseCredentialFields(html);

    // 2. Submit credentials.
    const tenantUrl = `${LOGIN_HOST}${settings.tenant}`;
    const submit = await this.request(jar, 'POST', `${tenantUrl}/SelfAsserted?tx=${settings.transId}&p=${settings.policy}`, {
      headers: {
        'X-CSRF-TOKEN': settings.csrf,
        'X-Requested-With': 'XMLHttpRequest',
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'Accept': 'application/json, text/javascript, */*; q=0.01',
      },
      data: new URLSearchParams({
        request_type: 'RESPONSE',
        [fields.userField]: this.email,
        [fields.passwordField]: this.password,
      }).toString(),
    });
    this.assertCredentialsAccepted(submit);

    // 3. Confirm; B2C answers with a redirect to the app's custom URL scheme.
    const confirmedUrl = `${tenantUrl}/api/${settings.api}/confirmed?rememberMe=false`
      + `&csrf_token=${encodeURIComponent(settings.csrf)}&tx=${settings.transId}&p=${settings.policy}`;
    const confirmed = await this.request(jar, 'GET', confirmedUrl, { stopAtScheme: `msal${this.clientId}:` });
    const location = confirmed.headers.location as string | undefined;
    if (!location?.startsWith(`msal${this.clientId}:`)) {
      throw new WattsAuthError(
        'Watts did not finish the sign-in. The account may require an extra step (multi-factor authentication, '
        + 'accepting new terms of use, or a CAPTCHA). Sign in once with the Watts Home app and try again.',
      );
    }
    const code = parseRedirect(location, state);

    // 4. Exchange the code for tokens.
    const token = await axios.post<TokenResponse>(this.endpoint('token'), new URLSearchParams({
      client_id: this.clientId,
      scope: SCOPE,
      grant_type: 'authorization_code',
      code,
      redirect_uri: this.redirectUri,
      code_verifier: verifier,
    }), {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      timeout: REQUEST_TIMEOUT_MS,
    });
    this.applyTokens(token.data);
    this.log.info('Signed in to Watts Home.');
  }

  private assertCredentialsAccepted(response: AxiosResponse) {
    let body: { status?: string | number; message?: string } = {};
    try {
      body = typeof response.data === 'string' ? JSON.parse(response.data) : response.data;
    } catch {
      // fall through to the generic check below
    }
    if (String(body.status) === '200' && response.status === 200) {
      return;
    }
    if (body.message && response.status < 500) {
      throw new WattsCredentialsError(`Watts rejected the email/password: ${body.message}`);
    }
    throw new WattsAuthError(`Watts did not accept the sign-in form (HTTP ${response.status}).`);
  }

  /** One HTTP request with manual redirects and cookies. Stops when a redirect targets the app's URL scheme. */
  private async request(
    jar: CookieJar,
    method: 'GET' | 'POST',
    url: string,
    options: { headers?: Record<string, string>; data?: string; stopAtScheme?: string } = {},
  ): Promise<AxiosResponse> {
    let currentUrl = url;
    let currentMethod = method;
    let data = options.data;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const response = await axios.request({
        url: currentUrl,
        method: currentMethod,
        data,
        maxRedirects: 0,
        timeout: REQUEST_TIMEOUT_MS,
        validateStatus: () => true,
        responseType: 'text',
        transformResponse: body => body,
        headers: {
          'User-Agent': BROWSER_UA,
          'Cookie': jar.header(),
          ...options.headers,
        },
      });
      jar.store(response);

      const location = response.headers.location as string | undefined;
      const isRedirect = response.status >= 300 && response.status < 400 && location;
      if (!isRedirect || location.startsWith(options.stopAtScheme ?? '\0')) {
        return response;
      }
      currentUrl = new URL(location, currentUrl).toString();
      currentMethod = 'GET';
      data = undefined;
    }
    throw new WattsAuthError('Too many redirects while signing in to Watts.');
  }
}
