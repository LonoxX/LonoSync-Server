import { markdownParts } from './markdownParts';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { createMediaRenderer, replaceMediaEmbeds, SHARE_PURIFY, type ShareMediaManifest } from './shareMedia';
import { replaceWikilinks } from './obsidianMarkdown';
import { decorateObsidian, preprocessObsidian } from './obsidianView';
import 'katex/dist/katex.min.css';
import { t } from '../i18n';

export function excerpt(body: string, anchor: string): string | undefined {
  if (!anchor) return body;
  const lines = body.split('\n');
  if (anchor.startsWith('^')) {
    const end = lines.findIndex(line => line.trimEnd().endsWith(' ' + anchor) || line.trim() === anchor);
    if (end < 0) return;
    let start = end;
    while (start && lines[start - 1].trim()) start--;
    return lines.slice(start, end + 1).join('\n').trimEnd().slice(0, -anchor.length);
  }
  const visible = markdownParts(body).map((part, i) => i % 2 ? part.replace(/[^\n]/g, ' ') : part).join('').split('\n');
  let start = 0;
  let limit = lines.length;
  for (const name of anchor.split('#')) {
    const index = visible.findIndex((line, i) => i >= start && i < limit && /^#{1,6}\s/.test(line) && line.replace(/^#+\s+/, '').trim() === name);
    if (index < 0) return;
    const depth = visible[index].match(/^#+/)![0].length;
    start = index + 1;
    let end = start;
    const boundary = new RegExp('^#{1,' + depth + '}\\s');
    while (end < limit && !boundary.test(visible[end])) end++;
    limit = end;
  }
  return lines.slice(start - 1, limit).join('\n');
}

// Random nonces prevent note HTML from forging math and footnote slots.
export function readingFragment(body: string, media: ShareMediaManifest) {
  const formulas: string[] = [];
  const definitions = new Map<string, string>();
  const refs: string[] = [];
  const nonce = crypto.randomUUID();
  const marker = (kind: string, index: number) => '<span data-target="' + nonce + kind + index + '"></span>';
  const pieces = markdownParts(body);
  for (let i = 0; i < pieces.length; i += 2) {
    pieces[i] = pieces[i].replace(/^\[\^([\w-]+)\]:[ \t]*(.+)$/gm, (_, id, text) => {
      definitions.set(id, text);
      return '';
    });
  }
  const prepared = pieces.map((s, i) => i % 2 ? s : s.split(/(https?:\/\/[^\s<>]+|!?\[\[[^\[\]\r\n]*\]\])/gi).map((part, j) => j % 2 ? part : part
    .replace(/(?<!\\)\$\$[^$]{1,8192}\$\$|(?<!\\)\$(?!\s)[^$\n]{0,2047}[^\s$\\]\$/g, value => marker('m', formulas.push(value) - 1))
    .replace(/\[\^([\w-]+)\]|\^\[([^\[\]\n]+)\]/g, (all, id, inline) => {
      const text = inline ?? definitions.get(id);
      return text ? marker('f', refs.push(text) - 1) : all;
    })
    .replace(/(?<!~)~([\p{L}\p{N}+-]+)~(?!~)/gu, '<sub>$1</sub>')
    .replace(/\^([\p{L}\p{N}+-]+)\^/gu, '<sup>$1</sup>')).join('')).join('');
  const markdown = replaceWikilinks(replaceMediaEmbeds(preprocessObsidian(prepared), media), true);
  const html = marked.parse(markdown, { async: false, gfm: true, renderer: createMediaRenderer(media) });
  const root = decorateObsidian(DOMPurify.sanitize(html, SHARE_PURIFY) ?? document.createDocumentFragment());
  const list = document.createElement('ol');
  list.className = 'footnotes';
  for (const span of root.querySelectorAll<HTMLElement>('span[data-target]')) {
    const value = span.dataset.target!;
    if (!value.startsWith(nonce)) continue;
    const index = Number(value.slice(nonce.length + 1));
    if (value[nonce.length] === 'm') {
      span.textContent = formulas[index];
      span.className = 'share-formula';
    } else {
      const li = document.createElement('li');
      li.textContent = refs[index];
      list.append(li);
      span.append(jump(String(index + 1), li));
      span.className = 'footnote-ref';
    }
    span.removeAttribute('data-target');
  }
  if (list.childElementCount) root.append(list);
  for (const li of root.querySelectorAll('li')) {
    const container = li.firstElementChild?.matches('p') ? li.firstElementChild : li;
    const node = container.firstChild;
    const task = node?.nodeType === Node.TEXT_NODE && node.textContent?.match(/^\[([^\s\]])\]\s/);
    if (!task || !node) continue;
    li.dataset.task = task[1];
    const status = document.createElement('span');
    status.className = 'task-status';
    status.textContent = task[1];
    node.textContent = node.textContent!.slice(task[0].length);
    container.prepend(status);
  }
  for (const link of root.querySelectorAll<HTMLAnchorElement>('a[href]')) {
    if (/^https?:/i.test(link.getAttribute('href') ?? '')) {
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.className = 'external-link';
    }
  }
  return root;
}

export function jump(label: string, target: HTMLElement) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'internal-link';
  button.textContent = label;
  button.onclick = () => {
    target.tabIndex = -1;
    target.focus();
    target.scrollIntoView({ block: 'center' });
  };
  return button;
}

export async function enhanceCode(root: HTMLElement, cancelled: () => boolean) {
  const formulas = root.querySelectorAll<HTMLElement>('.share-formula');
  if (formulas.length) {
    const { default: katex } = await import('katex');
    if (cancelled()) return;
    for (const el of formulas) {
      const value = el.textContent ?? '';
      const displayMode = value.startsWith('$$');
      const n = displayMode ? 2 : 1;
      katex.render(value.slice(n, -n), el, { displayMode, trust: false, throwOnError: false, maxExpand: 200, maxSize: 10 });
    }
  }
  const blocks = root.querySelectorAll<HTMLElement>('pre > code:not(.language-mermaid)');
  if (!blocks.length) return;
  const { default: hljs } = await import('highlight.js/lib/common');
  if (cancelled()) return;
  for (const code of blocks) {
    const text = code.textContent ?? '';
    const language = code.className.slice(9);
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.textContent = t('share.copy');
    copy.onclick = async () => {
      try { await navigator.clipboard.writeText(text); copy.textContent = t('share.copied'); }
      catch { copy.textContent = t('share.copyFailed'); }
    };
    code.before(copy);
    if (text.length > 50000 || !language || !hljs.getLanguage(language)) continue;
    try {
      const fragment = DOMPurify.sanitize(hljs.highlight(text, { language }).value, {
        ALLOWED_TAGS: ['span'], ALLOWED_ATTR: ['class'], RETURN_DOM_FRAGMENT: true,
      });
      if (fragment) code.replaceChildren(fragment);
    } catch {  }
  }
}
