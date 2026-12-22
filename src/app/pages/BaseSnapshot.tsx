import { useState } from 'react';
import { t } from '../i18n';

export function BaseSnapshot({ data }: { data: unknown }) {
  const [cards, setCards] = useState(false);
  const { columns, rows } = (data ?? {}) as { columns: string[]; rows: string[][] };
  if (!Array.isArray(columns) || !columns.length || columns.length > 32 || columns.some(c => typeof c !== 'string')
    || !Array.isArray(rows) || rows.length > 500 || rows.some(r => !Array.isArray(r) || r.length !== columns.length || r.some(v => typeof v !== 'string'))) {
    return <p role="alert">{t('share.tableInvalid')}</p>;
  }
  return <section>
    <button className="base-toggle" type="button" onClick={() => setCards(!cards)}>{cards ? t('share.showTable') : t('share.showCards')}</button>
    {cards ? <div className="base-grid">{rows.map((row, i) => <dl key={i}>
      {row.map((text, j) => <div key={j}><dt>{columns[j]}</dt><dd>{text}</dd></div>)}
    </dl>)}</div> : <div className="table-wrapper" tabIndex={0}><table>
      <thead><tr>{columns.map((text, i) => <th key={i}>{text}</th>)}</tr></thead>
      <tbody>{rows.map((row, i) => <tr key={i}>{row.map((text, j) => <td key={j}>{text}</td>)}</tr>)}</tbody>
    </table></div>}
  </section>;
}
