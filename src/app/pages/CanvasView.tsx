import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { ReadingView } from './SharedNote';
import { ExternalLink, FileQuestion, LayoutDashboard, Maximize, Minus, Moon, Plus, Sun } from 'lucide-react';
import {
  arrowHead,
  canvasBounds,
  canvasColor,
  canvasFileKind,
  edgeGeometry,
  fileLabel,
  paintOrder,
  safeUrl,
  type Canvas,
  type CanvasNode,
} from '../lib/canvas';
import { resolveMediaKey, type ShareMediaManifest } from '../lib/shareMedia';
import { fillMediaSlots } from '../lib/shareMediaLoader';
import { Logo } from '../components/Logo';
import './CanvasView.css';
import { t } from '../i18n';

export interface SharedCanvasNote {
  aliases?: string[];
  snippets?: string[];
  title: string;
  markdown: string;
  media?: ShareMediaManifest;
}

interface Props {
  title: string;
  canvas: Canvas;
  media: ShareMediaManifest;
  notes: Record<string, SharedCanvasNote>;
  token: string;
  shareKey: string;
}

interface View {
  x: number;
  y: number;
  s: number;
}

const MIN_SCALE = 0.05;
const MAX_SCALE = 4;
const FIT_PADDING = 48;
const GROUP_LABEL = 44;
const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);
function tint(color: string | undefined): CSSProperties | undefined {
  const c = canvasColor(color);
  return c ? ({ '--node-color': c } as CSSProperties) : undefined;
}

export default function CanvasView({ title, canvas, media, notes, token, shareKey }: Props) {
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const viewportRef = useRef<HTMLDivElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>({ x: 0, y: 0, s: 1 });
  const viewRef = useRef(view);
  viewRef.current = view;
  const bounds = useMemo(() => canvasBounds(canvas.nodes), [canvas]);
  const byId = useMemo(() => new Map(canvas.nodes.map((n) => [n.id, n])), [canvas]);
  const ordered = useMemo(() => paintOrder(canvas.nodes), [canvas]);

  const fit = useCallback(() => {
    const el = viewportRef.current;
    if (!el || !bounds) return;
    const w = el.clientWidth;
    const h = el.clientHeight;
    const top = canvas.nodes.some((n) => n.type === 'group' && n.label && n.y === bounds.minY) ? GROUP_LABEL : 0;
    const minY = bounds.minY - top;
    const bw = bounds.maxX - bounds.minX;
    const bh = bounds.maxY - minY;
    const s = clamp(Math.min((w - 2 * FIT_PADDING) / bw, (h - 2 * FIT_PADDING) / bh), MIN_SCALE, 1);
    setView({ s, x: (w - bw * s) / 2 - bounds.minX * s, y: (h - bh * s) / 2 - minY * s });
  }, [bounds, canvas]);

  useLayoutEffect(() => fit(), [fit]);

  const zoomAt = useCallback((px: number, py: number, factor: number) => {
    const v = viewRef.current;
    const s = clamp(v.s * factor, MIN_SCALE, MAX_SCALE);
    const r = s / v.s;
    setView({ s, x: px - (px - v.x) * r, y: py - (py - v.y) * r });
  }, []);

  const zoomCenter = (factor: number) => {
    const el = viewportRef.current;
    if (el) zoomAt(el.clientWidth / 2, el.clientHeight / 2, factor);
  };

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientHeight : 1;
      const dx = e.deltaX * unit;
      const dy = e.deltaY * unit;
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const rect = el.getBoundingClientRect();
        zoomAt(e.clientX - rect.left, e.clientY - rect.top, Math.exp(-dy * 0.01));
        return;
      }
      const body = (e.target as HTMLElement).closest<HTMLElement>('.canvas-card-body');
      if (body) {
        const canY = dy < 0 ? body.scrollTop > 0 : body.scrollTop + body.clientHeight < body.scrollHeight - 1;
        const canX = dx < 0 ? body.scrollLeft > 0 : body.scrollLeft + body.clientWidth < body.scrollWidth - 1;
        if ((dy !== 0 && canY) || (dx !== 0 && canX)) return;
      }
      e.preventDefault();
      setView((v) => ({ ...v, x: v.x - dx, y: v.y - dy }));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomAt]);

  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if ((e.target as HTMLElement).closest('a, button, video, audio, object, input')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const map = pointers.current;
    const prev = map.get(e.pointerId);
    if (!prev) return;
    if (map.size === 1) {
      setView((v) => ({ ...v, x: v.x + e.clientX - prev.x, y: v.y + e.clientY - prev.y }));
    } else if (map.size === 2) {
      const [other] = [...map.entries()].filter(([id]) => id !== e.pointerId).map(([, p]) => p);
      const rect = e.currentTarget.getBoundingClientRect();
      const before = Math.hypot(prev.x - other.x, prev.y - other.y);
      const after = Math.hypot(e.clientX - other.x, e.clientY - other.y);
      const midX = (e.clientX + other.x) / 2 - rect.left;
      const midY = (e.clientY + other.y) / 2 - rect.top;
      if (before > 0) zoomAt(midX, midY, after / before);
      setView((v) => ({ ...v, x: v.x + (e.clientX - prev.x) / 2, y: v.y + (e.clientY - prev.y) / 2 }));
    }
    map.set(e.pointerId, { x: e.clientX, y: e.clientY });
  };
  const onPointerUp = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.target !== e.currentTarget) return;
    const step = 60;
    const pan: Record<string, [number, number]> = {
      ArrowLeft: [step, 0],
      ArrowRight: [-step, 0],
      ArrowUp: [0, step],
      ArrowDown: [0, -step],
    };
    if (pan[e.key]) {
      const [dx, dy] = pan[e.key];
      setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
    } else if (e.key === '+' || e.key === '=') zoomCenter(1.2);
    else if (e.key === '-') zoomCenter(1 / 1.2);
    else if (e.key === '0') fit();
    else return;
    e.preventDefault();
  };

  const cards = useMemo(() => {
    const slots = new Map<string, string>();
    for (const n of canvas.nodes) {
      if (n.type === 'file' && Object.hasOwn(media, n.file)) slots.set(n.id, n.file);
      if (n.type === 'group' && n.background) {
        const key = resolveMediaKey(n.background, media);
        if (key) slots.set(n.id, key);
      }
    }
    return slots;
  }, [canvas, media]);

  useEffect(() => {
    const root = layerRef.current;
    if (!root) return;
    return fillMediaSlots(root, token, shareKey, (el) => {
      if (el.closest('.markdown-preview-view')) return undefined;
      const key = el.dataset.media ?? '';
      return Object.hasOwn(media, key) ? media[key] : undefined;
    });
  }, [cards, media, notes, token, shareKey]);

  const renderNode = (n: CanvasNode) => {
    const box: CSSProperties = { left: n.x, top: n.y, width: n.width, height: n.height, ...tint(n.color) };
    const colored = n.color && canvasColor(n.color) ? ' is-colored' : '';
    if (n.type === 'group') {
      return (
        <div key={n.id} className={`canvas-group${colored}`} style={box} role="listitem" aria-label={n.label ? t('canvas.groupNamed', { name: n.label }) : t('canvas.group')}>
          {cards.has(n.id) && (
            <div className={`canvas-group-bg is-${n.backgroundStyle}`}><span className="lonosync-media" data-media={cards.get(n.id)} /></div>
          )}
          {n.label && <div className="canvas-group-label">{n.label}</div>}
        </div>
      );
    }
    if (n.type === 'link') {
      const href = safeUrl(n.url);
      let host = n.url;
      try {
        host = new URL(n.url).host;
      } catch {
      }
      return (
        <div key={n.id} className={`canvas-card canvas-link${colored}`} style={box} role="listitem">
          <div className="canvas-card-body">
            <ExternalLink aria-hidden="true" className="canvas-link-icon" />
            <div className="canvas-link-host">{host}</div>
            {href ? (
              <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="canvas-link-url">
                {n.url}
              </a>
            ) : (
              <span className="canvas-link-url">{n.url}</span>
            )}
          </div>
        </div>
      );
    }
    if (n.type === 'file') {
      const note = Object.hasOwn(notes, n.file) ? notes[n.file] : undefined;
      const entry = Object.hasOwn(media, n.file) ? media[n.file] : undefined;
      const kind = canvasFileKind(n.file, entry?.mime);
      if (note) {
        return (
          <div key={n.id} className={`canvas-card canvas-note${colored}`} style={box} role="listitem" data-note={n.file}>
            <div className="canvas-card-title">{note.title}</div>
            <div className="canvas-card-body obsidian-share"><ReadingView note={note} token={token} shareKey={shareKey} theme={theme} notes={notes} /></div>
          </div>
        );
      }
      if (entry) {
        return (
          <div key={n.id} className={`canvas-card canvas-file is-${kind}${colored}`} style={box} role="listitem" aria-label={entry.name}>
            <div className="canvas-card-body"><span className="lonosync-media" data-media={cards.get(n.id)} /></div>
          </div>
        );
      }
      const Icon = kind === 'canvas' ? LayoutDashboard : FileQuestion;
      return (
        <div key={n.id} className={`canvas-card canvas-missing${colored}`} style={box} role="listitem">
          <div className="canvas-card-body">
            <Icon aria-hidden="true" />
            <span>{fileLabel(n.file)}</span>
            <small>{kind === 'canvas' ? t('canvas.nested') : t('canvas.notShared')}</small>
          </div>
        </div>
      );
    }
    return (
      <div key={n.id} className={`canvas-card canvas-text${colored}`} style={box} role="listitem">
        <div className="canvas-card-body obsidian-share"><ReadingView note={{ title: '', markdown: n.text, media }} token={token} shareKey={shareKey} theme={theme} notes={notes} /></div>
      </div>
    );
  };

  const dark = theme === 'dark';
  const themeLabel = dark ? t('theme.light') : t('theme.dark');
  let dot = 20 * view.s;
  while (dot < 12) dot *= 2;

  return (
    <div className="canvas-view" data-theme={theme}>
      <div
        ref={viewportRef}
        className="canvas-viewport"
        tabIndex={0}
        role="region"
        aria-label={t('canvas.region', { title })}
        style={{ backgroundSize: `${dot}px ${dot}px`, backgroundPosition: `${view.x}px ${view.y}px` }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onKeyDown={onKeyDown}
      >
        <div ref={layerRef} className="canvas-layer" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.s})` }}>
          <div role="list" aria-label={t('canvas.cards')}>
            {ordered.filter((n) => n.type === 'group').map(renderNode)}
          </div>
          <svg className="canvas-edges" aria-hidden="true">
            {canvas.edges.map((e) => {
              const from = byId.get(e.fromNode)!;
              const to = byId.get(e.toNode)!;
              const g = edgeGeometry(from, to, e.fromSide, e.toSide);
              const color = canvasColor(e.color);
              return (
                <g key={e.id} style={color ? ({ '--edge-color': color } as CSSProperties) : undefined}>
                  <path d={g.path} />
                  {e.toEnd === 'arrow' && <polygon points={arrowHead(g.end, g.endDir)} />}
                  {e.fromEnd === 'arrow' && <polygon points={arrowHead(g.start, g.startDir)} />}
                </g>
              );
            })}
          </svg>
          <div role="list" aria-label={t('canvas.cards')}>
            {ordered.filter((n) => n.type !== 'group').map(renderNode)}
          </div>
          {canvas.edges.map((e) => {
            if (!e.label) return null;
            const g = edgeGeometry(byId.get(e.fromNode)!, byId.get(e.toNode)!, e.fromSide, e.toSide);
            return (
              <div key={e.id} className="canvas-edge-label" style={{ left: g.mid.x, top: g.mid.y }}>
                {e.label}
              </div>
            );
          })}
        </div>
        {canvas.nodes.length === 0 && <p className="canvas-empty">{t('canvas.empty')}</p>}
      </div>

      <header className="canvas-header">
        <a href="/" aria-label="LonoSync">
          <Logo className="h-6 w-6" />
        </a>
        <h1>{title}</h1>
      </header>

      <div className="canvas-toolbar" role="toolbar" aria-label={t('canvas.toolbar')}>
        <button type="button" onClick={() => zoomCenter(1 / 1.2)} aria-label={t('canvas.zoomOut')} title={t('canvas.zoomOut')}>
          <Minus aria-hidden="true" />
        </button>
        <button type="button" className="canvas-zoom" onClick={fit} aria-label={t('canvas.fit')} title={t('canvas.fit')}>
          {Math.round(view.s * 100)} %
        </button>
        <button type="button" onClick={() => zoomCenter(1.2)} aria-label={t('canvas.zoomIn')} title={t('canvas.zoomIn')}>
          <Plus aria-hidden="true" />
        </button>
        <button type="button" onClick={fit} aria-label={t('canvas.fit')} title={t('canvas.fit')}>
          <Maximize aria-hidden="true" />
        </button>
        <button type="button" onClick={() => setTheme(dark ? 'light' : 'dark')} aria-label={themeLabel} title={themeLabel}>
          {dark ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
        </button>
      </div>
    </div>
  );
}
