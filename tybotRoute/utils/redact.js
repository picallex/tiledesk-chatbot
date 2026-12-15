const REDACTED = '[REDACTED]';
const MAX_DEPTH = 10;

const SENSITIVE_KEY = /^(authorization|proxy-authorization|x-api-key|api[-_]?key|cookie|set-cookie|x-auth-token|token|secret|client[-_]secret|password)$/i;

// axios keeps the raw request headers as text (request._header), so key-based redaction alone misses them.
const RAW_HEADER = /\b(authorization|proxy-authorization|x-api-key|api[-_]?key|cookie|set-cookie|x-auth-token)(\s*:\s*)[^\r\n]*/gi;

function redactString(value) {
  return value.replace(RAW_HEADER, '$1$2' + REDACTED);
}

// Returns a redacted copy: the logged objects (axios config, sockets) are still in use by their owners.
function redact(value, depth, seen) {
  if (typeof value === 'string') return redactString(value);
  if (value === null || typeof value !== 'object') return value;
  if (Buffer.isBuffer(value) || value instanceof Date) return value;
  if (seen.has(value)) return '[Circular]';
  if (depth >= MAX_DEPTH) return '[Truncated]';

  seen.add(value);
  let copy;
  if (Array.isArray(value)) {
    copy = value.map((item) => redact(item, depth + 1, seen));
  } else {
    copy = {};
    for (const key of Object.keys(value)) {
      const item = value[key];
      if (typeof item === 'function') continue;
      copy[key] = SENSITIVE_KEY.test(key) ? REDACTED : redact(item, depth + 1, seen);
    }
  }
  seen.delete(value);
  return copy;
}

// Mutates only the top level of the winston info: its symbol keys (level, splat) must survive.
function redactInfo(info) {
  for (const key of Object.keys(info)) {
    info[key] = SENSITIVE_KEY.test(key) ? REDACTED : redact(info[key], 0, new Set());
  }
  return info;
}

module.exports = { redact: (value) => redact(value, 0, new Set()), redactInfo, REDACTED };
