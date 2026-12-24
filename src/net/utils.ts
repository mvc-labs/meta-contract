import * as zlib from 'zlib'

const SENSITIVE_HEADER = /authorization|signature|token|secret|key|cookie/i

/**
 * Copy of request headers with credential bearing values masked, safe to write to logs
 */
export function redactHeaders(headers: any) {
  const redacted = { ...headers }
  for (const name in redacted) {
    if (SENSITIVE_HEADER.test(name)) {
      redacted[name] = '***'
    }
  }
  return redacted
}

/**
 * Check and invoke callback function
 */
export const invokeCallback = function (...args: any[]) {
  let cb = arguments[0]
  if (!!cb && typeof cb === 'function') {
    cb.apply(null, Array.prototype.slice.call(arguments, 1))
  }
}

export async function gzip(data: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    zlib.gzip(data, (err, val) => {
      if (err) {
        reject(err)
        return
      }
      resolve(val)
    })
  })
}
