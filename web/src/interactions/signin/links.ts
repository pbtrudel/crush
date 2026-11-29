import { safeHref } from '../../chat/markdown/links'

// webHref answers a provider address the dialog may link: http or https
// only, canonicalised by the URL parser, or null. A sign-in page is never a
// mailto link, and anything else (javascript:, data:, a relative path)
// stays text.
export function webHref(url: string): string | null {
  const href = safeHref(url)
  return href !== null && /^https?:/i.test(href) ? href : null
}

export function hostOf(href: string): string {
  return new URL(href).host
}
