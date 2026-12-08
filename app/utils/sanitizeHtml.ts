/**
 * Helpers that make untrusted book markup (MOBI HTML, FB2 text) safe to inject into the app DOM.
 *
 * Book content runs in the same WebView as the app, which has access to Capacitor plugins
 * (filesystem, SQLite with AI API keys), so any script execution path must be removed.
 */

const DANGEROUS_ELEMENTS =
  'script, style, link, meta, base, iframe, frame, frameset, object, embed, applet, form, input, button, textarea, select, option, svg, math, template, noscript';

const URL_ATTRIBUTES = new Set([
  'href',
  'src',
  'srcset',
  'xlink:href',
  'action',
  'formaction',
  'background',
  'poster',
  'lowsrc',
  'dynsrc',
  'data',
]);

const UNSAFE_URL_PATTERN = /^(?:javascript|vbscript|data:(?!image\/(?:png|gif|jpe?g|webp|bmp)[;,]))/i;

/** Escapes text so it can be concatenated into an HTML string as plain text. */
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isUnsafeUrl(value: string): boolean {
  // Browsers ignore control characters and whitespace inside the scheme (e.g. "java\tscript:").
  // eslint-disable-next-line no-control-regex
  const normalized = value.replace(/[\u0000-\u0020\u007f-\u009f]/g, '');
  return UNSAFE_URL_PATTERN.test(normalized);
}

/**
 * Removes executable content from an inert (DOMParser-created) document or fragment:
 * dangerous elements, inline event handlers and script-capable URLs.
 * Must run before the nodes are attached to the live document.
 */
export function sanitizeBookMarkup(root: ParentNode): void {
  root.querySelectorAll(DANGEROUS_ELEMENTS).forEach((el) => {
    el.remove();
  });

  root.querySelectorAll('*').forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on') || name === 'srcdoc') {
        el.removeAttribute(attr.name);
        continue;
      }
      if (URL_ATTRIBUTES.has(name) && isUnsafeUrl(attr.value)) {
        el.removeAttribute(attr.name);
      }
    }
  });
}
