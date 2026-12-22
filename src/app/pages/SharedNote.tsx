import { mermaidSource } from '../lib/mermaidSource';
import { BaseSnapshot } from './BaseSnapshot';
import { shareCss } from '../lib/shareCss';
import { useMemo, lazy, Suspense, useEffect, useRef, useState } from 'react';
import { fillMediaSlots } from '../lib/shareMediaLoader';
import { parseCanvas, type Canvas } from '../lib/canvas';
import type { SharedCanvasNote } from './CanvasView';
import { createPortal } from 'react-dom';
import { readingFragment, enhanceCode, excerpt, jump } from '../lib/shareReading';
import DOMPurify from 'dompurify';
import { getPublicNoteShare, getPublicNoteShareMedia } from '../api';
import { decryptShare, decryptShareMediaPart } from '../crypto';
import { formatDate } from '../format';
import { safeMediaMime, type ShareMediaManifest } from '../lib/shareMedia';
import { Logo } from '../components/Logo';
import './ObsidianShare.css';

import { drawingJSON } from '../lib/drawing';

import { formatPropertyValue, ICON, parseFrontmatter, PROPERTY_ICON, type NoteProperty } from '../lib/obsidianView';
import { DisplayError, errorMessage } from '../lib/errors';
import { t } from '../i18n';
const Drawing = lazy(() => {
  Object.assign(window, { EXCALIDRAW_ASSET_PATH: import.meta.env.DEV
    ? '/node_modules/@excalidraw/excalidraw/dist/dev/' : '/drawing/' });
  return import('./Drawing');
});

const CanvasView = lazy(() => import('./CanvasView'));

interface SharePayload {
  title: string;
  markdown: string;
  format?: string;
  snippets?: string[];
  snapshot?: unknown;
  accent?: string;
  notes?: Record<string, SharedCanvasNote>;
  mtime?: number;
  media?: ShareMediaManifest;
}

type State =
  | { kind: 'loading' }
  | { kind: 'ok'; title: string; payload: SharePayload; updatedAt: number; media: ShareMediaManifest; key: string }
  | { kind: 'drawing'; title: string; json: string }
  | { kind: 'canvas'; title: string; canvas: Canvas; media: ShareMediaManifest; notes: Record<string, SharedCanvasNote>; key: string }
  | { kind: 'error'; message: string };

export function SharedNote({ token }: { token: string }) {
  const [wide, setWide] = useState<boolean>();
  const [theme, setTheme] = useState<'light' | 'dark'>();
  const [state, setState] = useState<State>({ kind: 'loading' });


  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    void (async () => {
      try {
        // Keep the key in the fragment so it stays off the server.
        const key = window.location.hash.replace(/^#/, '').trim();
        if (!key) throw new DisplayError(t('share.incomplete'));
        const { cipher, updatedAt } = await getPublicNoteShare(token);
        let payload: SharePayload;
        try {
          payload = await decryptShare<SharePayload>(cipher, key);
        } catch {
          throw new DisplayError(t('share.invalidLink'));
        }
        if (!payload || typeof payload.markdown !== 'string') throw new DisplayError(t('share.invalid'));
        if (payload.format === 'canvas') {
          const canvas = parseCanvas(payload.markdown ?? '');
          if (!canvas) throw new DisplayError(t('share.canvasBroken'));
          if (!cancelled) setState({ kind: 'canvas', title: payload.title || t('share.canvasTitle'), canvas, media: payload.media ?? {}, notes: payload.notes ?? {}, key });
          return;
        }
        if (typeof payload.title !== 'string') payload.title = '';
        let json = drawingJSON(payload.markdown ?? '', payload.title, payload.format);
        if (json !== null) {
          JSON.parse(json);
          const images = Object.entries(payload.media ?? {}).filter(([id, entry]) => id.startsWith('drawing:') && Array.isArray(entry?.parts) && safeMediaMime(entry?.mime).startsWith('image/'));
          if (images.length) {
            const scene = JSON.parse(json);
            scene.files ??= {};
            for (const [name, entry] of images) {
              if (cancelled) return;
              const parts: Uint8Array[] = [];
              for (const part of entry.parts) parts.push(await decryptShareMediaPart(await getPublicNoteShareMedia(token, part, controller.signal), key, part));
              const reader = new FileReader();
              const dataURL = await new Promise<string>((resolve, reject) => {
                reader.onload = () => resolve(String(reader.result));
                reader.onerror = () => reject(new Error('image could not be read'));
                reader.readAsDataURL(new Blob(parts as BlobPart[], { type: safeMediaMime(entry.mime) }));
              });
              const id = name.slice('drawing:'.length);
              scene.files[id] = { id, mimeType: safeMediaMime(entry.mime), dataURL, created: payload.mtime ?? 0 };
            }
            json = JSON.stringify(scene);
          }
          if (!cancelled) setState({ kind: 'drawing', title: payload.title || t('share.drawingTitle'), json });
          return;
        }
        const media = payload.media ?? {};
        if (!cancelled) setState({ kind: 'ok', title: payload.title || t('share.noteTitle'), payload, updatedAt, media, key });
      } catch (e) {
        if (!cancelled) setState({ kind: 'error', message: errorMessage(e, t('share.invalid')) });
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [token]);

  useEffect(() => {
    if (state.kind === 'ok' || state.kind === 'drawing') document.title = `${state.title} - LonoSync`;
  }, [state]);

  if (state.kind === 'canvas') {
    return <main aria-label={state.title} className="fixed inset-0 bg-neutral-900 text-white">
      <Suspense fallback={<p role="status" className="p-4">{t('share.canvasLoading')}</p>}>
        <CanvasView title={state.title} canvas={state.canvas} media={state.media} notes={state.notes} token={token} shareKey={state.key} />
      </Suspense>
    </main>;
  }

  if (state.kind === 'drawing') {
    return <main aria-label={state.title} className="fixed inset-0 bg-neutral-900 text-white">
      <Suspense fallback={<p role="status" className="p-4">{t('share.drawingLoading')}</p>}>
        <Drawing json={state.json} />
      </Suspense>
    </main>;
  }

  const expanded = wide ?? (state.kind === 'ok' && isWide(parseFrontmatter(state.payload.markdown).props));
  const accent = state.kind === 'ok' ? state.payload.accent : undefined;
  return (
    <div data-theme={theme} style={typeof accent === 'string' && /^#[a-f0-9]{6}$/i.test(accent)
      ? { '--interactive-accent': accent } as React.CSSProperties : undefined} className={expanded ? 'obsidian-share is-wide' : 'obsidian-share'}>
      <header className="obsidian-share-bar">
        <a href="/" className="obsidian-share-brand" aria-label="LonoSync">
          <Logo className="h-5 w-5" />
          <span>LonoSync</span>
        </a>
        {state.kind === 'ok' && <span className="obsidian-share-file">{state.title}</span>}
        <button type="button" aria-label={t('share.toggleWidth')} aria-pressed={expanded} onClick={() => setWide(!expanded)}>↔</button>
        <button type="button" aria-label={t('share.toggleTheme')} onClick={() => setTheme(
          (theme ?? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark')) === 'dark' ? 'light' : 'dark'
        )}>◐</button>
      </header>

      <main className="markdown-reading-view">
        <div className="markdown-preview-sizer">
          {state.kind === 'loading' && <p className="obsidian-share-status" role="status">{t('common.loading')}</p>}

          {state.kind === 'error' && (
            <div className="obsidian-share-status" role="alert">
              <h1 className="inline-title">{t('share.cannotOpen')}</h1>
              <p>{state.message}</p>
            </div>
          )}

          {state.kind === 'ok' && (
            <>
              <h1 className="inline-title">{state.title}</h1>
              {state.payload.snapshot ? <BaseSnapshot data={state.payload.snapshot} /> :
                <ReadingView note={state.payload} token={token} shareKey={state.key} notes={state.payload.notes} theme={theme} />}
              <footer className="obsidian-share-footer">
                {t('share.footer', { date: formatDate(state.updatedAt) })}
              </footer>
            </>
          )}
        </div>
      </main>
    </div>
  );
}

function chartColors(dark: boolean) {
  const text = dark ? '#dadada' : '#222222';
  const muted = dark ? '#a3a3a3' : '#5c5c5c';
  const line = dark ? '#3f3f3f' : '#d4d4d4';
  return {
    dataLabelOutsideColor: text, dataLabelColor: text, backgroundColor: 'transparent', plotColorPalette: dark ? '#6cb6ff' : '#0969da', titleColor: text,
    xAxisLabelColor: muted, xAxisTitleColor: muted, xAxisLineColor: line, xAxisTickColor: line,
    yAxisLabelColor: muted, yAxisTitleColor: muted, yAxisLineColor: line, yAxisTickColor: line,
  };
}

const WIDE_CLASSES = new Set(['wide', 'wide-page', 'full-width']);
const isWide = (props: NoteProperty[]) =>
  props.some((p) => /^cssclasses$|^cssclass$/i.test(p.key) && p.values.some((v) => WIDE_CLASSES.has(v.toLowerCase())));

function Icon({ name }: { name: string }) {
  return (
    <svg className="svg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
      strokeLinejoin="round" aria-hidden="true" dangerouslySetInnerHTML={{ __html: Object.hasOwn(ICON, name) ? ICON[name] : ICON.text }} />
  );
}

function Properties({ props }: { props: NoteProperty[] }) {
  return (
    <details className="metadata-container" open>
      <summary className="metadata-properties-heading">
        <span className="metadata-fold"><Icon name="chevron" /></span>
        {t('share.properties')}
      </summary>
      <div className="metadata-properties">
        {props.map((p) => (
          <div className="metadata-property" key={p.key} data-property-type={p.kind}>
            <div className="metadata-property-key">
              <Icon name={PROPERTY_ICON[p.kind]} />
              <span>{p.key}</span>
            </div>
            <div className="metadata-property-value">
              {p.kind === 'checkbox' ? (
                <input type="checkbox" checked={p.values[0]?.toLowerCase() === 'true'} disabled aria-label={p.key} />
              ) : p.kind === 'tags' || p.kind === 'list' ? (
                <span className="multi-select">
                  {p.values.map((v, i) => (
                    <span className={p.kind === 'tags' ? 'multi-select-pill tag-pill' : 'multi-select-pill'} key={i}>
                      {p.kind === 'tags' ? v.replace(/^#/, '') : v}
                    </span>
                  ))}
                  {p.values.length === 0 && <span className="metadata-empty">{t('share.empty')}</span>}
                </span>
              ) : p.values[0] ? (
                <span className={/^\[\[.+\]\]$/.test(p.values[0]) ? 'internal-link' : undefined}>
                  {formatPropertyValue(p.kind, p.values[0]).replace(/^\[\[(.+)\]\]$/, '$1')}
                </span>
              ) : (
                <span className="metadata-empty">{t('share.empty')}</span>
              )}
            </div>
          </div>
        ))}
      </div>
    </details>
  );
}

function renderDiagrams(root: HTMLElement, theme?: string) {
  const scheme = window.matchMedia('(prefers-color-scheme: light)');
  const meta = root.closest('.canvas-view,.note-embed') ? null : document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  const previous = meta?.content;
  const blocks = Array.from(root.querySelectorAll('pre > code.language-mermaid'), code => {
    const pre = code.parentElement!;
    const box = document.createElement('div');
    box.className = 'mermaid';
    pre.replaceWith(box);
    box.append(pre);
    return { box, pre, source: code.textContent ?? '' };
  });
  let generation = 0;
  const update = async () => {
    const current = ++generation;
    const selected = host?.getAttribute('data-theme') ?? theme;
    const dark = selected ? selected === 'dark' : !scheme.matches;
    if (meta) meta.content = dark ? '#1e1e1e' : '#ffffff';
    if (!blocks.length) return;
    const fail = ({ box, pre }: typeof blocks[number]) => {
      const error = document.createElement('p');
      error.setAttribute('role', 'alert');
      error.className = 'mermaid-error';
      error.textContent = t('share.diagramFailed');
      box.replaceChildren(error, pre);
    };
    try {
      const { default: mermaid } = await import('mermaid');
      if (current !== generation) return;
      mermaid.initialize({
        startOnLoad: false,
        suppressErrorRendering: true,
        maxTextSize: 20000,
        maxEdges: 300,
        securityLevel: 'strict',
        theme: dark ? 'dark' : 'default',
        fontFamily: 'ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
        themeVariables: { xyChart: chartColors(dark) },
        xyChart: {
          showDataLabelOutsideBar: true,
          titleFontSize: 17,
          titlePadding: 16,
          xAxis: { showTick: false, labelPadding: 8 },
          yAxis: { showTick: false, showAxisLine: false, labelPadding: 8 },
        },
      });

      for (const block of blocks) {
        const { source, box } = block;
        if (current !== generation) return;
        try {
          const { svg } = await mermaid.render('m' + crypto.randomUUID(), mermaidSource(source));
          if (current !== generation) return;
          // Use <img> to isolate Mermaid SVG scripts, external requests and styles.
          const clean = DOMPurify.sanitize(svg, {
            USE_PROFILES: { svg: true, svgFilters: true },
            FORBID_TAGS: ['foreignObject', 'foreignobject', 'script', 'image', 'a', 'animate', 'set'],
          });
          const img = document.createElement('img');
          const viewBox = new DOMParser().parseFromString(clean, 'image/svg+xml').documentElement.getAttribute('viewBox');
          const width = Number(viewBox?.trim().split(/[ ,\s]+/)[2]);
          if (Number.isFinite(width) && width > 0) img.width = Math.ceil(width);
          img.alt = t('share.diagramAlt');
          img.onerror = () => { if (current === generation) fail(block); };
          img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(clean);
          box.replaceChildren(img);
        } catch { if (current === generation) fail(block); }
      }
    } catch { if (current === generation) blocks.forEach(fail); }
  };
  const observer = new MutationObserver(update);
  const host = (root.closest('.canvas-view') ?? root.closest('.obsidian-share'));
  if (host) observer.observe(host, { attributes: true, attributeFilter: ['data-theme'] });
  void update();
  scheme.addEventListener('change', update);
  return () => {
    observer.disconnect();
    generation++;
    scheme.removeEventListener('change', update);
    if (meta && previous !== undefined) meta.content = previous;
  };
}

export function ReadingView({ note, token, shareKey, notes, theme }: {
  note: SharedCanvasNote; token: string; shareKey: string; notes?: Record<string, SharedCanvasNote>; theme?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [embeds, setEmbeds] = useState<{ host: HTMLElement; note: SharedCanvasNote }[]>([]);
  const { props, body } = useMemo(() => parseFrontmatter(note.markdown), [note.markdown]);
  const [scope] = useState(() => crypto.randomUUID());
  const css = useMemo(() => shareCss(note.snippets, scope,
    props.filter(p => /^cssclasses$|^cssclass$/i.test(p.key)).flatMap(p => p.values)), [props, note.snippets, scope]);
  const visible = props.filter(p => !/^(cssclasses?|publish|published|permalink|draft)$/i.test(p.key));
  useEffect(() => {
    const root = ref.current!;
    const media = note.media ?? {};
    try {
      root.replaceChildren(readingFragment(body, media));
    } catch {
      const error = document.createElement('p');
      error.setAttribute('role', 'alert');
      error.textContent = t('share.renderFailed');
      root.replaceChildren(error);
      setEmbeds([]);
      return;
    }
    const children: typeof embeds = [];
    let remaining = 500000;
    const targets = new Map<string, HTMLElement>();
    for (const heading of root.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6')) {
      targets.set('#' + heading.textContent?.trim(), heading);
    }
    for (const block of root.querySelectorAll<HTMLElement>('p,li')) {
      const match = block.lastChild?.textContent?.match(/\s(\^[\w-]+)$/);
      if (match && block.lastChild?.nodeType === Node.TEXT_NODE) {
        targets.set('#' + match[1], block);
        block.lastChild.textContent = block.lastChild.textContent!.slice(0, -match[0].length);
      }
    }
    const byAlias = new Map<string, SharedCanvasNote>();
    for (const child of Object.values(notes ?? {})) {
      if (Array.isArray(child?.aliases)) for (const alias of child.aliases) byAlias.set(alias, child);
    }
    for (const el of root.querySelectorAll<HTMLElement>('span.internal-embed,span.internal-link')) {
      const target = el.dataset.target ?? el.title;
      const [path, ...anchors] = target.split('#');
      const anchor = anchors.join('#');
      if (!path || !el.matches('.internal-embed')) continue;
      const child = notes && Object.hasOwn(notes, path) ? notes[path] : byAlias.get(path);
      if (typeof child?.markdown !== 'string' || children.length >= 32 || child.markdown.length > remaining) continue;
      remaining -= child.markdown.length;
      const section = anchor ? excerpt(parseFrontmatter(child.markdown).body, anchor) : child.markdown;
      if (section === undefined) continue;
      el.replaceChildren();
      el.className = 'note-embed';
      children.push({ host: el, note: { ...child, markdown: section } });
      targets.set(path, el);
      targets.set(target, el);
    }
    setEmbeds(children);
    for (const el of root.querySelectorAll<HTMLElement>('span.internal-link')) {
      const target = targets.get(el.title) ?? targets.get(el.title.split('#')[0]);
      if (target) el.replaceWith(jump(el.textContent ?? '', target));
    }
    for (const link of root.querySelectorAll<HTMLAnchorElement>('a[href]')) {
      const href = link.getAttribute('href') ?? '';
      if (/^(https?:|mailto:|tel:)/i.test(href)) continue;
      let name = href;
      try { name = decodeURIComponent(name); } catch {  }
      const target = targets.get(name) ?? targets.get(name.replace(/\.md$/i, ''));
      if (target) link.replaceWith(jump(link.textContent ?? '', target));
      else {
        link.removeAttribute('href');
        link.className = 'internal-link';
      }
    }
    for (const heading of root.querySelectorAll<HTMLElement>(':scope > :is(h1,h2,h3,h4,h5,h6)')) {
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'heading-fold';
      toggle.setAttribute('aria-label', t('share.toggleSection'));
      toggle.setAttribute('aria-expanded', 'true');
      toggle.textContent = '⌄';
      toggle.onclick = () => {
        const folding = toggle.getAttribute('aria-expanded') === 'true';
        toggle.setAttribute('aria-expanded', String(!folding));
        toggle.textContent = folding ? '›' : '⌄';
        for (let n = heading.nextElementSibling; n; n = n.nextElementSibling) {
          if (/^H[1-6]$/.test(n.tagName) && n.tagName <= heading.tagName) break;
          const depth = Number(n.getAttribute('data-folds') ?? 0) + (folding ? 1 : -1);
          n.setAttribute('data-folds', String(depth));
          n.toggleAttribute('hidden', depth > 0);
        }
      };
      heading.prepend(toggle);
    }
    let cancelled = false;
    void enhanceCode(root, () => cancelled).catch(() => {  });
    const diagrams = renderDiagrams(root);
    const cleanup = fillMediaSlots(root, token, shareKey, slot => {
      const key = slot.dataset.media ?? '';
      return Object.hasOwn(media, key) ? media[key] : undefined;
    });
    return () => { cancelled = true; diagrams(); cleanup(); };
  }, [body, note.media, token, shareKey, notes]);
  return <>
    {!!visible.length && <Properties props={visible} />}
    {embeds.map(({ host, note: child }, i) => createPortal(<>
      <strong>{child.title}</strong>
      <ReadingView note={child} token={token} shareKey={shareKey} theme={theme} />
    </>, host, String(i)))}
    {css && <style>{css}</style>}
    <div className="markdown-preview-view" data-share-scope={scope}><div ref={ref} className="markdown-preview-section" /></div>
  </>;
}
