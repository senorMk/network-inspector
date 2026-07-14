/**
 * Generic secret / email / token / cookie redaction.
 *
 * Site-agnostic: instead of knowing field names for one site, it recognizes
 * *categories* of sensitive data (auth headers, session cookies, credential
 * field names, emails, long digit runs) and, crucially, propagates any secret
 * VALUE it has seen so the same token is scrubbed everywhere it re-appears
 * (query params, cookies, aliased JSON fields, nested bodies).
 */

const MASK = '••••••••'

/** JSON field names whose values are always sensitive (case-insensitive, substring). */
const SENSITIVE_KEY_PATTERNS = [
  'password',
  'passwd',
  'pwd',
  'secret',
  'token',
  'apikey',
  'api_key',
  'api-key',
  'accesskey',
  'access_token',
  'refresh_token',
  'id_token',
  'auth',
  'authorization',
  'bearer',
  'sessionid',
  'session_id',
  'sessionkey',
  'credential',
  'privatekey',
  'private_key',
  'clientsecret',
  'client_secret',
  'otp',
  'pin',
  'cvv',
  'cvc',
  'securitycode',
  'card',
  'cardnumber',
  'ssn'
]

/** HTTP headers whose values are always sensitive (lower-cased comparison). */
const SENSITIVE_HEADERS = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'x-api-key',
  'x-auth-token',
  'x-csrf-token',
  'x-xsrf-token',
  'api-key'
])

/** Cookie names (substring, case-insensitive) whose values are sensitive. */
const SENSITIVE_COOKIE_PATTERNS = [
  '.aspnet',
  'aspnet',
  '.aspxauth',
  'aspxauth',
  'asp.net_sessionid',
  'sessionid',
  'session',
  'auth',
  'token',
  'csrf',
  'xsrf',
  'jwt',
  '__requestverificationtoken'
]

const EMAIL_RE = /([A-Za-z0-9._%+-])([A-Za-z0-9._%+-]*)(@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/g
// 7+ consecutive digits (phone numbers, card fragments, long ids)
const LONG_DIGITS_RE = /\b\d{7,}\b/g
// Bearer tokens / JWTs embedded in free text
const BEARER_RE = /\b[Bb]earer\s+[A-Za-z0-9._~+/-]+=*/g
const JWT_RE = /\beyJ[A-Za-z0-9._-]{10,}\b/g

function isSensitiveKey(key: string): boolean {
  const k = key.toLowerCase()
  return SENSITIVE_KEY_PATTERNS.some((p) => k.includes(p))
}

function isSensitiveCookie(name: string): boolean {
  const n = name.toLowerCase()
  return SENSITIVE_COOKIE_PATTERNS.some((p) => n.includes(p))
}

function maskEmail(_full: string, first: string, _mid: string, domain: string): string {
  return `${first}****${domain}`
}

export class Redactor {
  /** Concrete secret values seen at least once; scrubbed wherever they recur. */
  private readonly known = new Set<string>()

  constructor(private readonly enabled: boolean = true) {}

  get isEnabled(): boolean {
    return this.enabled
  }

  /** Remember a concrete secret value so it is scrubbed everywhere it recurs. */
  registerSecret(value: string | undefined | null): void {
    if (!value) return
    const v = String(value).trim()
    // Ignore very short values — too generic, would over-redact.
    if (v.length >= 6) this.known.add(v)
  }

  /** Replace any previously-registered secret value found inside `s`. */
  private replaceKnown(s: string): string {
    if (this.known.size === 0) return s
    let out = s
    for (const secret of this.known) {
      if (secret && out.includes(secret)) {
        out = out.split(secret).join(MASK)
      }
    }
    return out
  }

  /** Redact free-form text (response bodies, form payloads). */
  redactText(input: string | null | undefined): string {
    if (input == null) return ''
    if (!this.enabled) return input
    let s = input
    // Register + strip bearer / jwt tokens as secrets so they propagate.
    s = s.replace(BEARER_RE, (m) => {
      this.registerSecret(m.replace(/^[Bb]earer\s+/, ''))
      return 'Bearer ' + MASK
    })
    s = s.replace(JWT_RE, (m) => {
      this.registerSecret(m)
      return MASK
    })
    s = s.replace(EMAIL_RE, maskEmail)
    s = s.replace(LONG_DIGITS_RE, (m) => MASK + m.slice(-2))
    s = this.replaceKnown(s)
    return s
  }

  /** Recursively redact a parsed JSON value; registers secrets by field name. */
  redactJson(value: unknown): unknown {
    if (!this.enabled) return value
    return this.walk(value)
  }

  private walk(value: unknown): unknown {
    if (value == null) return value
    if (typeof value === 'string') return this.redactText(value)
    if (typeof value === 'number' || typeof value === 'boolean') return value
    if (Array.isArray(value)) return value.map((v) => this.walk(v))
    if (typeof value === 'object') {
      const out: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        if (isSensitiveKey(k)) {
          if (typeof v === 'string') this.registerSecret(v)
          out[k] = MASK
        } else {
          out[k] = this.walk(v)
        }
      }
      return out
    }
    return value
  }

  /** Redact a header map; registers cookie/token values as propagating secrets. */
  redactHeaders(headers: Record<string, string> | undefined): Record<string, string> {
    if (!headers) return {}
    if (!this.enabled) return { ...headers }
    const out: Record<string, string> = {}
    for (const [rawKey, rawVal] of Object.entries(headers)) {
      const key = rawKey.toLowerCase()
      if (key === 'cookie' || key === 'set-cookie') {
        out[rawKey] = this.redactCookieHeader(rawVal)
      } else if (SENSITIVE_HEADERS.has(key)) {
        this.registerSecret(rawVal.replace(/^[A-Za-z]+\s+/, ''))
        out[rawKey] = MASK
      } else {
        out[rawKey] = this.redactText(rawVal)
      }
    }
    return out
  }

  private redactCookieHeader(header: string): string {
    // "a=1; b=2" (Cookie) or "name=value; Path=/; HttpOnly" (Set-Cookie).
    const COOKIE_ATTRS = new Set([
      'path',
      'domain',
      'expires',
      'max-age',
      'samesite',
      'secure',
      'httponly',
      'priority',
      'partitioned'
    ])
    return header
      .split(/;\s*/)
      .map((pair) => {
        const eq = pair.indexOf('=')
        if (eq === -1) return pair
        const name = pair.slice(0, eq)
        const val = pair.slice(eq + 1)
        // Preserve Set-Cookie attributes untouched.
        if (COOKIE_ATTRS.has(name.trim().toLowerCase())) return pair
        if (isSensitiveCookie(name)) {
          this.registerSecret(val)
          return `${name}=${MASK}`
        }
        return `${name}=${this.redactText(val)}`
      })
      .join('; ')
  }

  /** Redact a URL's query string (values of sensitive params + known secrets). */
  redactUrl(rawUrl: string): string {
    if (!this.enabled) return rawUrl
    let url: URL
    try {
      url = new URL(rawUrl)
    } catch {
      return this.replaceKnown(rawUrl)
    }
    for (const [key, val] of url.searchParams.entries()) {
      if (isSensitiveKey(key)) {
        this.registerSecret(val)
        url.searchParams.set(key, MASK)
      } else {
        url.searchParams.set(key, this.redactText(val))
      }
    }
    return this.replaceKnown(url.toString())
  }

  /**
   * Best-effort redact a body given its mime type. JSON is parsed & walked;
   * everything else is treated as text.
   */
  redactBody(body: string, mimeType?: string): string {
    if (!this.enabled) return body
    if (mimeType && /json/i.test(mimeType)) {
      try {
        const parsed = JSON.parse(body)
        return JSON.stringify(this.redactJson(parsed), null, 2)
      } catch {
        // fall through to text redaction
      }
    }
    return this.redactText(body)
  }
}

export const MASK_TOKEN = MASK
