import { appendFileSync, existsSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { dirname } from 'node:path'

const MAX_LOG_BYTES = 1024 * 1024

const REDACTIONS: Array<[RegExp, string]> = [
  [/sk-[A-Za-z0-9_-]{16,}/g, 'sk-[redacted]'],
  [/AIza[0-9A-Za-z_-]{20,}/g, 'AIza[redacted]'],
  [/Bearer\s+[A-Za-z0-9._~+/=-]{12,}/gi, 'Bearer [redacted]'],
  [/(api[_-]?key["'\s:=]+)[^\s"',}]{8,}/gi, '$1[redacted]'],
  [/data:image\/[a-z]+;base64,[A-Za-z0-9+/=]{64,}/g, 'data:image/[omitted]']
]

/** Removes anything that looks like a credential or embedded image payload from a log line. */
export function sanitizeForLog(text: string): string {
  return REDACTIONS.reduce((acc, [pattern, replacement]) => acc.replace(pattern, replacement), text)
}

export type LogLevel = 'info' | 'warn' | 'error'

/** Small file logger. Everything written passes through {@link sanitizeForLog}. */
export class Logger {
  constructor(
    private readonly file: string | null = null,
    private readonly echo = true
  ) {
    if (file) mkdirSync(dirname(file), { recursive: true })
  }

  info(message: string, error?: unknown): void {
    this.write('info', message, error)
  }

  warn(message: string, error?: unknown): void {
    this.write('warn', message, error)
  }

  error(message: string, error?: unknown): void {
    this.write('error', message, error)
  }

  private write(level: LogLevel, message: string, error?: unknown): void {
    const detail = error === undefined ? '' : ` | ${describeError(error)}`
    const line = sanitizeForLog(`${new Date().toISOString()} [${level}] ${message}${detail}`)
    if (this.echo) {
      if (level === 'error') console.error(line)
      else console.log(line)
    }
    if (!this.file) return
    try {
      this.rotateIfNeeded()
      appendFileSync(this.file, line + '\n', 'utf8')
    } catch {
      // Logging must never take the application down.
    }
  }

  private rotateIfNeeded(): void {
    if (!this.file || !existsSync(this.file)) return
    if (statSync(this.file).size > MAX_LOG_BYTES) renameSync(this.file, `${this.file}.old`)
  }
}

function describeError(error: unknown): string {
  if (error instanceof Error) {
    const stack = error.stack?.split('\n').slice(0, 6).join(' / ') ?? ''
    return `${error.name}: ${error.message}${stack ? ` (${stack})` : ''}`
  }
  return String(error)
}
