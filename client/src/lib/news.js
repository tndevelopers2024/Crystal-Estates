import { SERVER_BASE } from './api'
import { newsArticles as startingArticles } from '../data/news'

/**
 * Published news, as managed on the CRM's News page. The articles built into the
 * website are only used when the server can't be reached.
 */
export async function fetchNews() {
  try {
    const res = await fetch(`${SERVER_BASE}/api/news`, { cache: 'no-store', signal: AbortSignal.timeout(15000) })
    if (res.ok) {
      const data = await res.json()
      if (data.success && Array.isArray(data.articles)) return data.articles
    }
  } catch (err) {
    console.warn('Error fetching news from API:', err.message)
  }
  return startingArticles
}
