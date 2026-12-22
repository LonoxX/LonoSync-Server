
export type CanvasSide = 'top' | 'right' | 'bottom' | 'left';
type CanvasEnd = 'none' | 'arrow';

interface NodeBase {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  color?: string;
}

export type CanvasNode =
  | (NodeBase & { type: 'text'; text: string })
  | (NodeBase & { type: 'file'; file: string; subpath?: string })
  | (NodeBase & { type: 'link'; url: string })
  | (NodeBase & { type: 'group'; label?: string; background?: string; backgroundStyle?: 'cover' | 'ratio' | 'repeat' });

interface CanvasEdge {
  id: string;
  fromNode: string;
  toNode: string;
  fromSide?: CanvasSide;
  toSide?: CanvasSide;
  fromEnd: CanvasEnd;
  toEnd: CanvasEnd;
  color?: string;
  label?: string;
}

export interface Canvas {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
}

export interface Point {
  x: number;
  y: number;
}

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

const SIDES: readonly string[] = ['top', 'right', 'bottom', 'left'];
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const side = (v: unknown): CanvasSide | undefined => (typeof v === 'string' && SIDES.includes(v) ? (v as CanvasSide) : undefined);
const end = (v: unknown, fallback: CanvasEnd): CanvasEnd => (v === 'none' || v === 'arrow' ? v : fallback);

export function parseCanvas(json: string): Canvas | null {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const { nodes: rawNodes, edges: rawEdges } = raw as { nodes?: unknown; edges?: unknown };
  if (rawNodes !== undefined && !Array.isArray(rawNodes)) return null;
  const nodes: CanvasNode[] = [];
  const ids = new Set<string>();
  for (const n of (rawNodes ?? []) as Record<string, unknown>[]) {
    if (!n || typeof n !== 'object') continue;
    const id = str(n.id);
    if (!id || ids.has(id) || !num(n.x) || !num(n.y) || !num(n.width) || !num(n.height) || n.width <= 0 || n.height <= 0) continue;
    const base: NodeBase = { id, x: n.x, y: n.y, width: n.width, height: n.height, color: str(n.color) };
    let node: CanvasNode | null = null;
    if (n.type === 'text') node = { ...base, type: 'text', text: str(n.text) ?? '' };
    else if (n.type === 'file' && str(n.file)) node = { ...base, type: 'file', file: n.file as string, subpath: str(n.subpath) };
    else if (n.type === 'link' && str(n.url)) node = { ...base, type: 'link', url: n.url as string };
    else if (n.type === 'group') {
      const style = n.backgroundStyle === 'ratio' || n.backgroundStyle === 'repeat' ? n.backgroundStyle : 'cover';
      node = { ...base, type: 'group', label: str(n.label), background: str(n.background), backgroundStyle: style };
    }
    if (!node) continue;
    ids.add(id);
    nodes.push(node);
  }
  const edges: CanvasEdge[] = [];
  for (const e of (Array.isArray(rawEdges) ? rawEdges : []) as Record<string, unknown>[]) {
    if (!e || typeof e !== 'object') continue;
    const id = str(e.id);
    const fromNode = str(e.fromNode);
    const toNode = str(e.toNode);
    if (!id || !fromNode || !toNode || !ids.has(fromNode) || !ids.has(toNode)) continue;
    edges.push({
      id,
      fromNode,
      toNode,
      fromSide: side(e.fromSide),
      toSide: side(e.toSide),
      fromEnd: end(e.fromEnd, 'none'),
      toEnd: end(e.toEnd, 'arrow'),
      color: str(e.color),
      label: str(e.label),
    });
  }
  return { nodes, edges };
}

const PRESETS: Record<string, string> = {
  '1': '#fb464c',
  '2': '#e9973f',
  '3': '#e0de71',
  '4': '#44cf6e',
  '5': '#53dfdd',
  '6': '#a882ff',
};

export function canvasColor(color: string | undefined): string | undefined {
  if (!color) return undefined;
  if (Object.hasOwn(PRESETS, color)) return PRESETS[color];
  return /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(color) ? color : undefined;
}

export function canvasBounds(nodes: CanvasNode[]): Bounds | null {
  if (nodes.length === 0) return null;
  const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const n of nodes) {
    b.minX = Math.min(b.minX, n.x);
    b.minY = Math.min(b.minY, n.y);
    b.maxX = Math.max(b.maxX, n.x + n.width);
    b.maxY = Math.max(b.maxY, n.y + n.height);
  }
  return b;
}

function anchor(n: NodeBase, s: CanvasSide): Point {
  switch (s) {
    case 'top':
      return { x: n.x + n.width / 2, y: n.y };
    case 'bottom':
      return { x: n.x + n.width / 2, y: n.y + n.height };
    case 'left':
      return { x: n.x, y: n.y + n.height / 2 };
    case 'right':
      return { x: n.x + n.width, y: n.y + n.height / 2 };
  }
}

const NORMAL: Record<CanvasSide, Point> = {
  top: { x: 0, y: -1 },
  bottom: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};

export function facingSide(from: NodeBase, to: NodeBase): CanvasSide {
  const dx = to.x + to.width / 2 - (from.x + from.width / 2);
  const dy = to.y + to.height / 2 - (from.y + from.height / 2);
  if (Math.abs(dx) * from.height >= Math.abs(dy) * from.width) return dx >= 0 ? 'right' : 'left';
  return dy >= 0 ? 'bottom' : 'top';
}

export interface EdgeGeometry {
  path: string;
  start: Point;
  end: Point;
  startDir: Point;
  endDir: Point;
  mid: Point;
}

export function edgeGeometry(from: NodeBase, to: NodeBase, fromSide?: CanvasSide, toSide?: CanvasSide): EdgeGeometry {
  const fs = fromSide ?? facingSide(from, to);
  const ts = toSide ?? facingSide(to, from);
  const a = anchor(from, fs);
  const b = anchor(to, ts);
  const dist = Math.hypot(b.x - a.x, b.y - a.y);
  const k = Math.min(Math.max(dist / 2, 40), 150);
  const c1 = { x: a.x + NORMAL[fs].x * k, y: a.y + NORMAL[fs].y * k };
  const c2 = { x: b.x + NORMAL[ts].x * k, y: b.y + NORMAL[ts].y * k };
  const mid = {
    x: 0.125 * a.x + 0.375 * c1.x + 0.375 * c2.x + 0.125 * b.x,
    y: 0.125 * a.y + 0.375 * c1.y + 0.375 * c2.y + 0.125 * b.y,
  };
  return {
    path: `M${a.x},${a.y} C${c1.x},${c1.y} ${c2.x},${c2.y} ${b.x},${b.y}`,
    start: a,
    end: b,
    startDir: NORMAL[fs],
    endDir: NORMAL[ts],
    mid,
  };
}

export function arrowHead(tip: Point, outward: Point, size = 12): string {
  const bx = tip.x + outward.x * size;
  const by = tip.y + outward.y * size;
  const px = -outward.y * size * 0.5;
  const py = outward.x * size * 0.5;
  return `${tip.x},${tip.y} ${bx + px},${by + py} ${bx - px},${by - py}`;
}

export type CanvasFileKind = 'note' | 'image' | 'media' | 'canvas' | 'other';

export function canvasFileKind(path: string, mime?: string): CanvasFileKind {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'md') return 'note';
  if (ext === 'canvas') return 'canvas';
  if (mime?.startsWith('image/')) return 'image';
  if (mime) return 'media';
  return 'other';
}

export function paintOrder(nodes: CanvasNode[]): CanvasNode[] {
  const groups = nodes.filter((n) => n.type === 'group').sort((a, b) => b.width * b.height - a.width * a.height);
  return [...groups, ...nodes.filter((n) => n.type !== 'group')];
}

export function fileLabel(path: string): string {
  return path.split('/').pop() ?? path;
}

export function safeUrl(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
}
