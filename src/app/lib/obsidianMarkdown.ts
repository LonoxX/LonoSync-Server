import { markdownParts } from './markdownParts';

const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function replaceWikilinks(md: string, anchors = false): string {
  return markdownParts(md)
    .map((part, i) =>
      i % 2 === 1
        ? part
        : part.replace(/(!?)\[\[([^\[\]\r\n|#]*)(#[^\[\]\r\n|]*)?(?:\|([^\[\]\r\n]+))?\]\]/g, (_m, bang: string, target: string, _h, alias?: string) => {
            if (!target && (!anchors || !_h)) return _m;
            const t = escapeHtml(target.trim() + (anchors ? _h ?? '' : ''));
            if (bang) return `<span class="ob-embed" data-target="${t}">${t}</span>`;
            return `<a href="#" class="ob-link" data-target="${t}">${escapeHtml((alias ?? (target || _h)).trim())}</a>`;
          }),
    )
    .join('');
}
