/**
 * Input checks shared by every endpoint that saves contact details.
 * The CRM and website forms apply the same rules before sending.
 */
const str = (v) => (typeof v === 'string' ? v.trim() : typeof v === 'number' && Number.isFinite(v) ? String(v) : '')

/** Digits only; a pasted +91 prefix is dropped so numbers match across the app. */
export function cleanPhone(value) {
  const digits = str(value).replace(/\D/g, '')
  return digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits
}

export function phoneProblem(value) {
  const raw = str(value)
  if (value !== undefined && value !== null && value !== '' && !raw) return 'Enter a valid phone number.'
  if (!raw) return null
  if (/[^\d\s()+.-]/.test(raw)) return 'Enter a valid phone number: digits only.'
  const n = cleanPhone(raw).length
  return n < 10 || n > 15 ? 'Enter a valid phone number: at least 10 digits.' : null
}

export function emailProblem(value) {
  const raw = str(value)
  if (value !== undefined && value !== null && value !== '' && !raw) return 'Enter a valid email address.'
  if (!raw) return null
  return raw.length > 160 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(raw) ? 'Enter a valid email address.' : null
}

export function nameProblem(value, label = 'name') {
  const raw = str(value)
  if (!raw) return `Enter the ${label}.`
  if (!/\p{L}/u.test(raw)) return `The ${label} must contain letters.`
  return raw.length > 120 ? `The ${label} is too long.` : null
}

export const textOf = str
