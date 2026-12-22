import { markdownParts } from './markdownParts';
import { Renderer } from 'marked';
import { t } from '../i18n';

export interface ShareMediaEntry {
  name: string;
  mime: string;
  size: number;
  parts: string[];
}

export type ShareMediaManifest = Record<string, ShareMediaEntry>;

function isExternalMedia(link: string): boolean {
  return /^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i.test(link.trim());
}

const escapeAttr = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/\[/g, '&#91;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function resolveMediaKey(link: string, media: ShareMediaManifest): string | null {
  if (isExternalMedia(link)) return null;
  if (Object.hasOwn(media, link)) return link;
  const clean = link.split('#')[0].trim();
  if (Object.hasOwn(media, clean)) return clean;
  let decoded = clean;
  try {
    decoded = decodeURIComponent(clean);
  } catch {
  }
  if (isExternalMedia(decoded)) return null;
  if (Object.hasOwn(media, decoded)) return decoded;
  const base = decoded.split('/').pop();
  return Object.keys(media).find((k) => media[k]?.name === base || k.split('/').pop() === base) ?? null;
}

function parseSize(opts: string | undefined): string {
  const s = (opts ?? '').trim();
  return /^\d+(x\d+)?$/.test(s) ? s : '';
}

function placeholder(key: string, size: string, link = key): string {
  const page = link.match(/#page=([1-9]\d{0,5})$/)?.[1] ?? '';
  return `<span class="lonosync-media" data-media="${escapeAttr(key)}" data-size="${size}"${page ? ` data-page="${page}"` : ''}></span>`;
}

const WIKI_EMBED = /!\[\[([^\[\]\r\n|]+)(?:\|([^\[\]\r\n]*))?\]\]/g;
const MD_EMBED = /!\[([^\[\]\r\n]*)\]\([ \t]*(<[^>\[\r\n]+>|[^)\[\s]+)(?:[ \t]+"[^"\[\r\n]*")?[ \t]*\)/g;
function replaceInline(text: string, media: ShareMediaManifest): string {
  return text
    .replace(WIKI_EMBED, (all, link: string, opts?: string) => {
      const key = resolveMediaKey(link, media);
      return key ? placeholder(key, parseSize(opts), link) : all;
    })
    .replace(MD_EMBED, (all, alt: string, url: string) => {
      const key = resolveMediaKey(url.replace(/^<|>$/g, ''), media);
      return key ? placeholder(key, parseSize(alt.split('|')[1])) : all;
    });
}

export function replaceMediaEmbeds(markdown: string, media: ShareMediaManifest | undefined): string {
  if (!media || Object.keys(media).length === 0) return markdown;
  return markdownParts(markdown).map((part, i) => i % 2 ? part : replaceInline(part, media)).join('');
}

// Blob URLs inherit our origin, so exclude active documents like SVG, HTML and XML.
const SAFE_MIME = /^(image\/(png|jpeg|gif|webp|avif|bmp)|video\/(mp4|webm|ogg|quicktime)|audio\/(mpeg|mp4|ogg|wav|webm|flac|aac|x-m4a)|application\/pdf)$/;
export function safeMediaMime(mime: unknown): string {
  const m = typeof mime === 'string' ? mime.trim().toLowerCase() : '';
  return SAFE_MIME.test(m) ? m : 'application/octet-stream';
}

export const SHARE_PURIFY = {
  USE_PROFILES: { html: true },
  RETURN_DOM_FRAGMENT: true as const,
  ALLOW_DATA_ATTR: false,
  ADD_ATTR: ['data-media', 'data-size', 'data-target', 'data-page'],
  FORBID_TAGS: ['form', 'template', 'dialog', 'audio', 'video', 'source', 'button', 'textarea', 'select', 'option', 'style', 'link', 'meta', 'base'],
  FORBID_ATTR: ['formaction', 'action', 'style', 'id', 'name', 'autofocus', 'popover', 'contenteditable', 'tabindex', 'background', 'srcset'],
};

export function mediaElement(doc: Document, entry: ShareMediaEntry, url: string, size: string): HTMLElement {
  const [w, h] = parseSize(size).split('x');
  const mime = safeMediaMime(entry.mime);
  const sized = (el: HTMLElement) => {
    if (w) el.setAttribute('width', w);
    if (h) el.setAttribute('height', h);
    return el;
  };
  if (mime.startsWith('image/')) {
    const img = doc.createElement('img');
    img.src = url;
    img.alt = entry.name;
    img.loading = 'lazy';
    return sized(img);
  }
  if (mime.startsWith('video/')) {
    const video = doc.createElement('video');
    video.src = url;
    video.controls = true;
    video.preload = 'metadata';
    video.setAttribute('playsinline', '');
    return sized(video);
  }
  if (mime.startsWith('audio/')) {
    const audio = doc.createElement('audio');
    audio.src = url;
    audio.controls = true;
    audio.preload = 'metadata';
    return audio;
  }
  const link = doc.createElement('a');
  link.href = url;
  if (mime === 'application/pdf') {
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
  } else link.download = entry.name;
  link.textContent = t(mime === 'application/pdf' ? 'media.open' : 'media.download', { name: entry.name });
  const wrap = doc.createElement('span');
  wrap.className = 'lonosync-media-file';
  if (mime === 'application/pdf' && doc.defaultView?.navigator.pdfViewerEnabled) {
    const obj = doc.createElement('object');
    obj.data = url;
    obj.type = mime;
    wrap.appendChild(sized(obj));
  }
  wrap.appendChild(link);
  return wrap;
}

export function createMediaRenderer(media: ShareMediaManifest): Renderer {
  const renderer = new Renderer();
  const baseImage = renderer.image;
  renderer.image = function(token) {
    const key = resolveMediaKey(token.href, media);
    return key ? placeholder(key, parseSize(token.text.split('|')[1])) : baseImage.call(this, token);
  };
  return renderer;
}
