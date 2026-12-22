import { generate, parse, type CssNode } from 'css-tree';

const properties = new Set((
  'display flex-direction flex-wrap justify-content align-items align-content gap row-gap column-gap grid-template-columns ' +
  'padding padding-inline padding-block padding-left padding-right padding-top padding-bottom margin margin-inline margin-block ' +
  'margin-left margin-right margin-top margin-bottom color background-color font-weight font-style font-family font-size ' +
  'text-align line-height border border-radius border-width border-style border-color border-left border-right border-top border-bottom'
).split(' '));
const keywords = new Set((
  'flex inline-flex grid block inline inline-block row column wrap nowrap center stretch start end flex-start flex-end ' +
  'space-around space-between space-evenly auto solid dotted dashed double normal bold italic left right ' +
  'sans-serif serif monospace system-ui currentcolor transparent red green blue black white gray orange purple teal'
).split(' '));
const variable = /^var\(--(background-primary|background-secondary|background-modifier-border|text-normal|text-muted|text-accent|interactive-accent|font-text|font-mono)\)$/;
const simple = /^[a-zA-Z_][\w-]{0,63}$/;

function safeValue(node: CssNode, property: string): boolean {
  switch (node.type) {
    case 'Identifier': return keywords.has(node.name.toLowerCase());
    case 'Hash': return /^[a-f\d]{3}(?:[a-f\d]{1}|[a-f\d]{3}|[a-f\d]{5})?$/i.test(node.value);
    case 'Number': return +node.value >= 0 && +node.value <= (property === 'font-weight' ? 900 : 4);
    case 'Dimension': return +node.value >= 0 && +node.value <= (node.unit === 'px' ? 96 : 6) && /^(px|em|rem|fr)$/.test(node.unit);
    case 'Percentage': return +node.value >= 0 && +node.value <= 100;
    case 'Function': {
      const value = generate(node);
      return variable.test(value) || /^rgba?\([\d.,% ]{1,40}\)$/.test(value) || /^repeat\([1-6],1fr\)$/.test(value);
    }
    default: return false;
  }
}

// Vault classes on the host could activate application CSS.
function selector(node: CssNode, scope: string, classes: Set<string>) {
  if (node.type !== 'Selector' || node.children.size > 16) return '';
  let result = scope;
  let atRoot = true;
  let combinator = ' ';
  let pending = true;
  for (const part of node.children) {
    if (part.type === 'Combinator') {
      if (pending || (part.name !== ' ' && part.name !== '>')) return '';
      pending = true;
      atRoot = false;
      combinator = part.name;
      continue;
    }
    pending = false;
    if (part.type === 'ClassSelector' && atRoot && (part.name === 'markdown-preview-view' || classes.has(part.name))) { combinator = ''; continue; }
    if (part.type === 'ClassSelector' && simple.test(part.name)) result += combinator + '.' + part.name;
    else if (part.type === 'TypeSelector' && /^(p|div|span|h[1-6]|ul|li|ol|table|td|th|strong|em|blockquote|pre|code)$/.test(part.name)) result += combinator + part.name;
    else if (part.type === 'AttributeSelector' && part.name.name === 'data-callout' && part.matcher === '=' && !part.flags && part.value) {
      const name = part.value.type === 'String' ? part.value.value : part.value.name;
      if (!simple.test(name)) return '';
      result += combinator + '[data-callout="' + name + '"]';
    } else return '';
    atRoot = false;
    combinator = '';
  }
  return pending ? '' : result;
}

export function shareCss(input: unknown, id: string, classes: string[]): string {
  if (!Array.isArray(input) || input.length > 64 || !/^[a-z0-9-]+$/.test(id)) return '';
  const scope = '.markdown-preview-view[data-share-scope="' + id + '"]';
  const names = new Set(classes.filter(v => simple.test(v)));
  let remaining = 64000;
  const output: string[] = [];
  for (const css of input) {
    if (typeof css !== 'string' || (remaining -= css.length) < 0) return '';
    try {
      const sheet = parse(css, { onParseError(error) { throw error; } });
      if (sheet.type !== 'StyleSheet') continue;
      for (const rule of sheet.children) {
        if (rule.type !== 'Rule' || rule.prelude.type !== 'SelectorList' || rule.prelude.children.size > 16) continue;
        const selectors = rule.prelude.children.toArray().map(n => selector(n, scope, names)).filter(Boolean);
        if (!selectors.length) continue;
        const declarations: string[] = [];
        for (const d of rule.block.children) {
          if (d.type !== 'Declaration' || !properties.has(d.property.toLowerCase()) || d.important || d.value.type !== 'Value') continue;
          const values = d.value.children.toArray();
          if (!values.length || values.length > 8 || !values.every(value => safeValue(value, d.property.toLowerCase()))) continue;
          declarations.push(d.property.toLowerCase() + ':' + generate(d.value));
        }
        if (declarations.length) output.push(selectors.join(',') + '{' + declarations.join(';') + '}');
        if (output.length >= 256) return output.join('\n');
      }
    } catch {  }
  }
  return output.join('\n');
}
