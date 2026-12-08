import { describe, it, expect } from 'vitest';
import { escapeHtml, sanitizeBookMarkup } from '../../../app/utils/sanitizeHtml';

describe('sanitizeHtml', () => {
  it('escapes HTML special characters', () => {
    expect(escapeHtml(`a < b && "c" > 'd'`)).toBe('a &lt; b &amp;&amp; &quot;c&quot; &gt; &#39;d&#39;');
  });

  it('removes scripts, event handlers and script URLs from book markup', () => {
    const doc = new DOMParser().parseFromString(
      `<p onclick="x()">Text</p>
       <img src="x" onerror="alert(1)">
       <a href=" javascript:alert(1)">link</a>
       <a href="https://example.com">ok</a>
       <img src="data:image/png;base64,AAAA">
       <iframe></iframe>
       <script>alert(1)</script>`,
      'text/html',
    );

    sanitizeBookMarkup(doc);

    expect(doc.querySelector('script, iframe')).toBeNull();
    expect(doc.querySelector('[onclick], [onerror]')).toBeNull();
    const links = doc.querySelectorAll('a');
    expect(links[0].hasAttribute('href')).toBe(false);
    expect(links[1].getAttribute('href')).toBe('https://example.com');
    expect(doc.querySelectorAll('img')[1].getAttribute('src')).toBe('data:image/png;base64,AAAA');
    expect(doc.body.textContent).toContain('Text');
  });
});
