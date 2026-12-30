const SENSITIVE_KEY_PATTERN =
  /(api[-_]?key|secret|token|password|authorization|bearer|credential|service[-_]?role|private[-_]?key)/i;

const SECRET_VALUE_PATTERNS: readonly RegExp[] = [
  /AIza[0-9A-Za-z_-]{20,}/g,
  /sk-[0-9A-Za-z_-]{16,}/g,
  /nvapi-[0-9A-Za-z_-]{16,}/g,
  /eyJ[0-9A-Za-z_-]+\.[0-9A-Za-z_-]+\.[0-9A-Za-z_-]+/g,
];

const REDACTED = '[REDACTED]';

export function redactString(input: string): string {
  let output = input;
  for (const pattern of SECRET_VALUE_PATTERNS) {
    output = output.replace(pattern, REDACTED);
  }
  return output;
}

export function redactValue(value: unknown, depth = 0): unknown {
  if (depth > 4) {
    return '[TRUNCATED]';
  }
  if (typeof value === 'string') {
    return redactString(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item, depth + 1));
  }
  if (value !== null && typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        result[key] = REDACTED;
      } else {
        result[key] = redactValue(entry, depth + 1);
      }
    }
    return result;
  }
  return value;
}

export function logDebug(tag: string, message: string, meta?: Record<string, unknown>): void {
  if (!__DEV__) {
    return;
  }
  const safeMessage = redactString(message);
  if (meta) {
    console.info(`[${tag}] ${safeMessage}`, redactValue(meta));
    return;
  }
  console.info(`[${tag}] ${safeMessage}`);
}
