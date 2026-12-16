/** Contact-field rules for the website forms. The server applies the same ones. */

/** What a phone field may hold: digits only. A pasted +91 prefix is dropped. */
export function phoneInput(value) {
  const digits = String(value || '').replace(/\D/g, '')
  return (digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits).slice(0, 15)
}

export const isPhone = (v) => /^\d{10,15}$/.test(phoneInput(v))
export const isEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(v || '').trim())
export const isName = (v) => String(v || '').trim().length >= 2 && /\p{L}/u.test(v)

/** The first thing wrong with an enquiry, or '' when it can be sent. */
export function contactProblem({ name, phone, email }) {
  if (!isName(name)) return 'Please enter your name.'
  if (!isPhone(phone)) return 'Please enter a valid mobile number (at least 10 digits).'
  if (String(email || '').trim() && !isEmail(email)) return 'Please enter a valid email address.'
  return ''
}

/**
 * Save an enquiry. Returns the server's message when it refuses the details.
 * If the server can't be reached the visitor continues (WhatsApp still delivers it).
 */
export async function sendEnquiry(payload) {
  try {
    const res = await fetch('/api/enquiry', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    if (res.status === 400) return (await res.json().catch(() => ({}))).error || 'Please check your details.'
  } catch (err) {
    console.warn('Enquiry could not be saved:', err.message)
  }
  return ''
}
