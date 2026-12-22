import { markdownParts } from './markdownParts';

export type PropertyKind = 'text' | 'list' | 'tags' | 'number' | 'checkbox' | 'date' | 'datetime';
export interface NoteProperty {
  key: string;
  kind: PropertyKind;
  values: string[];
}

import { parse } from 'yaml';
import { locale, t } from '../i18n';

function kindOf(key: string, values: string[], isList: boolean): PropertyKind {
  if (/^(tags?|aliases?)$/i.test(key)) return key.toLowerCase().startsWith('tag') ? 'tags' : 'list';
  if (isList) return 'list';
  const v = values[0] ?? '';
  if (/^(true|false)$/i.test(v)) return 'checkbox';
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v)) return 'datetime';
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return 'date';
  if (v !== '' && !Number.isNaN(Number(v))) return 'number';
  return 'text';
}

export function parseFrontmatter(md: string): { props: NoteProperty[]; body: string } {
  const fallback = { props: [], body: md };
  const m = md.slice(0, 65537).match(/^\uFEFF?---\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/);
  if (!m || m[0].length > 65536) return fallback;
  const source = m[1] ?? '';
  if (source.split('\n').length > 500) return fallback;
  const props: NoteProperty[] = [];
  try {
    const data = parse(source, { schema: 'failsafe', maxAliasCount: 0, mapAsMap: true, logLevel: 'error' });
    if (data != null && !(data instanceof Map)) return fallback;
    let count = 0;
    for (const [key, value] of data ?? []) {
      const list = Array.isArray(value);
      const values = list ? value : value ? [value] : [];
      count += 1 + values.length;
      if (count > 500 || typeof key !== 'string' || values.some((v: unknown) => typeof v !== 'string')) return fallback;
      props.push({ key, kind: kindOf(key, values, list), values });
    }
  } catch { return fallback; }
  return { props, body: md.slice(m[0].length) };
}

export const PROPERTY_ICON: Record<PropertyKind, string> = {
  text: 'text', list: 'list', tags: 'tags', number: 'binary', checkbox: 'checkSquare', date: 'calendar', datetime: 'clock',
};

export function formatPropertyValue(kind: PropertyKind, v: string): string {
  if (kind === 'date' || kind === 'datetime') {
    const day = new Date(v.slice(0, 10) + 'T00:00:00Z');
    if (Number.isNaN(day.getTime()) || !day.toISOString().startsWith(v.slice(0, 10))) return v;
    const d = new Date(kind === 'date' ? `${v}T00:00:00` : v);
    if (!Number.isNaN(d.getTime()))
      return d.toLocaleString(locale(), kind === 'date'
        ? { day: '2-digit', month: '2-digit', year: 'numeric' }
        : { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }
  return v;
}

export function preprocessObsidian(md: string): string {
  return markdownParts(md)
    .map((part, i) =>
      i % 2 === 1
        ? part
        : part.replace(/https?:\/\/[^\s<>]+|!\[\[[^\[\]\n]*\]\]|%%[\s\S]*?%%|==(?=\S)([^=\n]*?\S)==/g,
          (all, highlight) => highlight ? '<mark>' + highlight + '</mark>' : all.startsWith('%%') ? '' : all),
    )
    .join('');
}

export const ICON: Record<string, string> = {
  text: '<path d="M17 6.1H3M21 12.1H3M15.1 18H3"/>',
  tags: '<path d="m15 5 6.3 6.3a2.4 2.4 0 0 1 0 3.4L17 19"/><path d="M9.586 5.586A2 2 0 0 0 8.172 5H3a1 1 0 0 0-1 1v5.172a2 2 0 0 0 .586 1.414L8.29 18.29a2.426 2.426 0 0 0 3.42 0l3.58-3.58a2.426 2.426 0 0 0 0-3.42z"/><circle cx="6.5" cy="9.5" r=".5" fill="currentColor"/>',
  binary: '<rect x="14" y="14" width="4" height="6" rx="2"/><rect x="6" y="4" width="4" height="6" rx="2"/><path d="M6 20h4M14 10h4M6 14h2v6M14 4h2v6"/>',
  checkSquare: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="m9 12 2 2 4-4"/>',
  calendar: '<path d="M8 2v4M16 2v4"/><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M3 10h18"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  pencil: '<path d="M21.17 6.81a1 1 0 0 0-3.99-3.98L3.84 16.17a2 2 0 0 0-.5.83l-1.32 4.35a.5.5 0 0 0 .62.62l4.35-1.32a2 2 0 0 0 .83-.5z"/><path d="m15 5 4 4"/>',
  clipboard: '<rect width="8" height="4" x="8" y="2" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="M12 11h4M12 16h4M8 11h.01M8 16h.01"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>',
  checkCircle: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
  flame: '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.07-2.14-.22-4.05 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.15.43-2.29 1-3a2.5 2.5 0 0 0 2.5 2.5z"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  help: '<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3M12 17h.01"/>',
  alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4M12 17h.01"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  zap: '<path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/>',
  bug: '<path d="m8 2 1.88 1.88M14.12 3.88 16 2M9 7.13v-1a3 3 0 1 1 6 0v1"/><path d="M12 20c-3.3 0-6-2.7-6-6v-3a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v3c0 3.3-2.7 6-6 6M12 20v-9M6.53 9C4.6 8.8 3 7.1 3 5M6 13H2M3 21c0-2.1 1.7-3.9 3.8-4M20.97 5c0 2.1-1.6 3.8-3.5 4M22 13h-4M17.2 17c2.1.1 3.8 1.9 3.8 4"/>',
  list: '<path d="M3 12h.01M3 18h.01M3 6h.01M8 12h13M8 18h13M8 6h13"/>',
  quote: '<path d="M16 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2zM5 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z"/>',
  chevron: '<path d="m9 18 6-6-6-6"/>',
};

const CALLOUTS: Record<string, [string, string]> = {};
for (const [type, icon, aliases] of [
  ['note', 'pencil', []],
  ['abstract', 'clipboard', ['summary', 'tldr']],
  ['info', 'info', []],
  ['todo', 'checkCircle', []],
  ['tip', 'flame', ['hint', 'important']],
  ['success', 'check', ['check', 'done']],
  ['question', 'help', ['help', 'faq']],
  ['warning', 'alert', ['caution', 'attention']],
  ['failure', 'x', ['fail', 'missing']],
  ['danger', 'zap', ['error']],
  ['bug', 'bug', []],
  ['example', 'list', []],
  ['quote', 'quote', ['cite']],
] as [string, string, string[]][]) {
  for (const name of [type, ...aliases]) CALLOUTS[name] = [type, icon];
}

function iconSvg(doc: Document, name: string): SVGSVGElement {
  const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2',
    'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', class: 'svg-icon' })) svg.setAttribute(k, v);
  svg.innerHTML = ICON[name] ?? ICON.pencil;
  return svg;
}

function buildCallout(doc: Document, bq: HTMLElement): void {
  const first = bq.firstElementChild;
  if (!first || first.tagName !== 'P') return;
  const head = first.firstChild;
  if (head?.nodeType !== Node.TEXT_NODE) return;
  const m = head.textContent?.match(/^\[!([\w-]+)(?:\|([\w \t-]*))?\]([+-]?)[ \t]*/);
  if (!m) return;
  const raw = m[1].toLowerCase();
  const [type, icon] = Object.hasOwn(CALLOUTS, raw) ? CALLOUTS[raw] : ['note', 'pencil'];
  const fold = raw === 'multi-column' ? '' : m[3];
  head.textContent = head.textContent!.slice(m[0].length);
  const inner = doc.createElement('span');
  inner.className = 'callout-title-inner';
  while (first.firstChild) {
    const node = first.firstChild;
    if (node.nodeName === 'BR') { node.remove(); break; }
    if (node.nodeType === Node.TEXT_NODE && node.textContent?.includes('\n')) {
      const rest = (node as Text).splitText(node.textContent.indexOf('\n'));
      rest.deleteData(0, 1);
      inner.append(node);
      break;
    }
    inner.append(node);
  }
  if (!inner.textContent?.trim() && !inner.childElementCount) inner.textContent = raw[0].toUpperCase() + raw.slice(1);
  if (!first.childElementCount && !first.textContent?.trim()) first.remove();

  const box = doc.createElement(fold ? 'details' : 'div');
  box.className = 'callout';
  box.dataset.callout = raw;
  box.dataset.calloutType = type;
  if (m[2]) box.dataset.calloutMetadata = m[2].trim();
  if (fold === '+') box.setAttribute('open', '');
  const title = doc.createElement(fold ? 'summary' : 'div');
  title.className = 'callout-title';
  const iconBox = doc.createElement('span');
  iconBox.className = 'callout-icon';
  iconBox.append(iconSvg(doc, icon));
  title.append(iconBox, inner);
  if (fold) {
    const chev = doc.createElement('span');
    chev.className = 'callout-fold';
    chev.append(iconSvg(doc, 'chevron'));
    title.append(chev);
  }
  const content = doc.createElement('div');
  content.className = 'callout-content';
  content.append(...Array.from(bq.childNodes));
  box.append(title, content);
  bq.replaceWith(box);
}

function decorateTags(doc: Document, root: DocumentFragment): void {
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if ((n.parentElement?.closest('code,pre,a,.tag,.callout-title') ?? null) === null && /(^|\s)#[^\s#]/.test((n as Text).data)) nodes.push(n as Text);
  }
  for (const node of nodes) {
    const parts = node.data.split(/((?:^|(?<=\s))#[\p{L}\p{N}_/-]*[\p{L}_/-][\p{L}\p{N}_/-]*)/u);
    if (parts.length === 1) continue;
    const frag = doc.createDocumentFragment();
    parts.forEach((p, i) => {
      if (i % 2 === 1) {
        const tag = doc.createElement('span');
        tag.className = 'tag';
        tag.textContent = p;
        frag.append(tag);
      } else if (p) frag.append(p);
    });
    node.replaceWith(frag);
  }
}

function decorateWikilinks(root: DocumentFragment): void {
  for (const a of Array.from(root.querySelectorAll<HTMLAnchorElement>('a.ob-link'))) {
    const span = a.ownerDocument.createElement('span');
    span.className = 'internal-link';
    span.title = a.dataset.target ?? '';
    span.textContent = a.textContent;
    a.replaceWith(span);
  }
  for (const e of Array.from(root.querySelectorAll<HTMLElement>('span.ob-embed'))) {
    e.className = 'internal-embed is-unresolved';
    e.textContent = t('share.notIncluded', { target: e.dataset.target ?? '' });
  }
}

export function decorateObsidian(root: DocumentFragment, doc: Document = document): DocumentFragment {
  for (const el of root.querySelectorAll('[class]')) {
    if (!(el.matches('span.lonosync-media,span.ob-embed,a.ob-link') && el.classList.length === 1)
      && !(el.tagName === 'CODE' && /^language-[\w+-]+$/.test(el.className))) el.removeAttribute('class');
  }
  for (const input of root.querySelectorAll('input')) {
    if (!input.matches('li input[type="checkbox"][disabled]')) input.remove();
    else input.setAttribute('aria-label', input.closest('li')?.textContent?.trim() || t('share.task'));
  }
  for (const pre of root.querySelectorAll('pre')) pre.tabIndex = 0;
  const quotes = Array.from(root.querySelectorAll<HTMLElement>('blockquote')).reverse();
  for (const bq of quotes) buildCallout(doc, bq);
  decorateWikilinks(root);
  decorateTags(doc, root);
  for (const t of Array.from(root.querySelectorAll('table'))) {
    const wrap = doc.createElement('div');
    wrap.className = 'table-wrapper';
    wrap.tabIndex = 0;
    t.replaceWith(wrap);
    wrap.append(t);
  }
  return root;
}
