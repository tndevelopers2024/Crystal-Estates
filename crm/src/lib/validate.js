/** Field rules for the CRM forms. The server applies the same contact rules. */

/** What a phone field may hold: digits only. A pasted +91 prefix is dropped. */
export function phoneInput(value) {
  const digits = String(value || '').replace(/\D/g, '')
  return (digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits).slice(0, 15)
}

/** Amounts take digits, commas and a decimal point, plus "L" / "lakh" / "Cr" after the number. */
export function amountInput(value) {
  const s = String(value || '').replace(/[^0-9.,₹\slakhcroes]/gi, '')
  const first = s.search(/\d/)
  return first < 0 ? s.replace(/[a-z]/gi, '') : s.slice(0, first).replace(/[a-z]/gi, '') + s.slice(first)
}

export function phoneProblem(value) {
  const raw = String(value || '').trim()
  if (!raw) return ''
  const n = phoneInput(raw).length
  return /[^\d\s()+.-]/.test(raw) || n < 10 ? 'Enter a valid phone number (at least 10 digits).' : ''
}

export function emailProblem(value) {
  const raw = String(value || '').trim()
  return raw && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(raw) ? 'Enter a valid email address.' : ''
}

export function nameProblem(value, label = 'name') {
  const raw = String(value || '').trim()
  if (!raw) return `Enter the ${label}.`
  return /\p{L}/u.test(raw) ? '' : `The ${label} must contain letters.`
}
