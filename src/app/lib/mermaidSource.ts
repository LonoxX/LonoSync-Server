import { parse } from 'yaml';
import { DisplayError } from './errors';
import { t } from '../i18n';

export function mermaidSource(input: string): string {
  if (input.length > 20000) throw new DisplayError(t('share.diagramTooLarge'));
  const source = input.replace(/%%\s*\{[^]*?\}%%/g, '').trimStart();
  const header = /^---[ \t]*\r?\n([\s\S]*?)^---[ \t]*(?:\r?\n|$)/m.exec(source);
  const hasHeader = header?.index === 0;
  let body = hasHeader ? source.slice(header[0].length) : source;
  if (/^\s*---|%%\s*\{/m.test(body)) throw new DisplayError(t('share.diagramHeader'));
  if (!hasHeader) return body;

  const data = parse(header[1], { mapAsMap: true, maxAliasCount: 0 });
  if (!(data instanceof Map)) return body;
  const title = data.get('title');
  const config = data.get('config');
  const chart = config instanceof Map && config.get('xyChart');
  const xyChart: Record<string, number | boolean | string> = {};
  if (chart instanceof Map) {
    for (const key of ['width', 'height']) {
      const n = chart.get(key);
      if (Number.isSafeInteger(n) && n > 0 && n <= 16384) xyChart[key] = n;
    }
    for (const key of ['showDataLabel', 'showDataLabelOutsideBar']) {
      if (typeof chart.get(key) === 'boolean') xyChart[key] = chart.get(key);
    }
    if (xyChart.showDataLabel) xyChart.showDataLabelOutsideBar = true;
    const orientation = chart.get('chartOrientation');
    if (orientation === 'vertical' || orientation === 'horizontal') xyChart.chartOrientation = orientation;
  }
  if (xyChart.showDataLabel && /^\s*xychart(?:-beta)?\s*$/m.test(body) && !/^\s*line\b/m.test(body)) {
    const bars = [...body.matchAll(/^\s*bar\s*\[([\d., +\-]+)\]\s*$/gm)];
    const values = bars.flatMap(match => match[1].split(',').map(Number));
    if (values.length && values.every(value => Number.isFinite(value) && value >= 0)) {
      const ceiling = Math.ceil(Math.max(...values) * 1.15);
      if (ceiling > 0) body = body.replace(/^([ \t]*y-axis(?:[ \t]+"[^"\n]*")?)[ \t]*$/m, '$1 0 --> ' + ceiling);
    }
  }
  const settings = {
    ...(typeof title === 'string' && !/[\r\n\u0085\u2028\u2029]/.test(title) && !title.includes('%%') && { title }),
    ...(Object.keys(xyChart).length > 0 && { config: { xyChart } }),
  };
  return Object.keys(settings).length ? `---\n${JSON.stringify(settings)}\n---\n${body}` : body;
}
