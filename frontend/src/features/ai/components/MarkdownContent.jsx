import { Fragment } from 'react';

const INLINE_TOKEN = /(`[^`\n]+`|\*\*[^*\n]+\*\*|__[^_\n]+__|\*[^*\n]+\*|_[^_\n]+_)/g;

function renderInline(text, keyPrefix) {
  const parts = String(text).split(INLINE_TOKEN);

  return parts.map((part, index) => {
    if (!part) {
      return null;
    }

    const key = `${keyPrefix}-${index}`;

    if (part.length > 2 && part.startsWith('`') && part.endsWith('`')) {
      return <code key={key}>{part.slice(1, -1)}</code>;
    }

    if (
      part.length > 4 &&
      ((part.startsWith('**') && part.endsWith('**')) ||
        (part.startsWith('__') && part.endsWith('__')))
    ) {
      return <strong key={key}>{renderInline(part.slice(2, -2), key)}</strong>;
    }

    if (
      part.length > 2 &&
      ((part.startsWith('*') && part.endsWith('*')) || (part.startsWith('_') && part.endsWith('_')))
    ) {
      return <em key={key}>{renderInline(part.slice(1, -1), key)}</em>;
    }

    return <Fragment key={key}>{part}</Fragment>;
  });
}

function isBlockStart(line) {
  return (
    /^```/.test(line) ||
    /^#{1,6}\s+/.test(line) ||
    /^\s*[-*+]\s+/.test(line) ||
    /^\s*\d+[.)]\s+/.test(line) ||
    /^\s*>\s?/.test(line) ||
    /^\s*(---|\*\*\*|___)\s*$/.test(line)
  );
}

/**
 * Splits a table row on unescaped pipes while honoring escaped pipes (`\|`)
 * and single-backtick inline code spans. Multi-backtick code spans are not
 * fully supported; this renderer implements a safe subset of GFM, not all of it.
 */
function splitTableCells(line) {
  const trimmed = line.trim();
  const cells = [];
  let current = '';
  let inCode = false;
  let leadingDelimiter = false;

  for (let i = 0; i < trimmed.length; i += 1) {
    const char = trimmed[i];

    if (char === '\\' && trimmed[i + 1] === '|') {
      current += '|';
      i += 1;
      continue;
    }

    if (char === '`') {
      inCode = !inCode;
      current += char;
      continue;
    }

    if (char === '|' && !inCode) {
      if (cells.length === 0 && current === '') {
        leadingDelimiter = true;
      }
      cells.push(current);
      current = '';
      continue;
    }

    current += char;
  }

  const trailingDelimiter = current === '' && cells.length > 0 && trimmed.endsWith('|');
  cells.push(current);

  if (leadingDelimiter) {
    cells.shift();
  }
  if (trailingDelimiter) {
    cells.pop();
  }

  return cells.map((cell) => cell.trim());
}

function hasTableDelimiter(line) {
  if (typeof line !== 'string') {
    return false;
  }

  let inCode = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === '\\' && line[i + 1] === '|') {
      i += 1;
      continue;
    }
    if (char === '`') {
      inCode = !inCode;
      continue;
    }
    if (char === '|' && !inCode) {
      return true;
    }
  }
  return false;
}

function isTableRowLine(line) {
  return hasTableDelimiter(line);
}

function isTableSeparatorRow(line) {
  if (!hasTableDelimiter(line)) {
    return false;
  }
  const cells = splitTableCells(line);
  return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
}

function getColumnAlignment(cell) {
  if (cell.startsWith(':') && cell.endsWith(':')) {
    return 'center';
  }
  if (cell.startsWith(':')) {
    return 'left';
  }
  if (cell.endsWith(':')) {
    return 'right';
  }
  return null;
}

function isTableStart(lines, index) {
  if (index >= lines.length) {
    return false;
  }
  if (isBlockStart(lines[index]) || !isTableRowLine(lines[index])) {
    return false;
  }
  const next = lines[index + 1];
  if (next === undefined || !isTableSeparatorRow(next)) {
    return false;
  }
  const headerCells = splitTableCells(lines[index]);
  const separatorCells = splitTableCells(next);
  return headerCells.length === separatorCells.length;
}

function parseTable(lines, startIndex) {
  const headerCells = splitTableCells(lines[startIndex]);
  const separatorCells = splitTableCells(lines[startIndex + 1]);
  const alignments = separatorCells.map(getColumnAlignment);
  const columnCount = headerCells.length;
  const normalizeCells = (cells) =>
    Array.from({ length: columnCount }, (_, idx) =>
      typeof cells[idx] === 'string' ? cells[idx] : ''
    );

  const bodyRows = [];
  let i = startIndex + 2;
  while (i < lines.length && isTableRowLine(lines[i]) && !isBlockStart(lines[i])) {
    bodyRows.push(normalizeCells(splitTableCells(lines[i])));
    i += 1;
  }

  const headerRow = (
    <tr key="header-row">
      {headerCells.map((cell, idx) => {
        const alignment = alignments[idx] ?? null;
        return (
          <th
            key={idx}
            scope="col"
            className={`ai-table__th${alignment ? ` ai-table__th--${alignment}` : ''}`}
          >
            {renderInline(cell, `table-h-${idx}`)}
          </th>
        );
      })}
    </tr>
  );

  const tbodyRows = bodyRows.map((row, rowIndex) => (
    <tr key={rowIndex}>
      {row.map((cell, cellIndex) => {
        const alignment = alignments[cellIndex] ?? null;
        return (
          <td
            key={cellIndex}
            className={`ai-table__td${alignment ? ` ai-table__td--${alignment}` : ''}`}
          >
            {renderInline(cell, `table-b-${rowIndex}-${cellIndex}`)}
          </td>
        );
      })}
    </tr>
  ));

  return {
    table: (
      <table>
        <thead>{headerRow}</thead>
        <tbody>{tbodyRows}</tbody>
      </table>
    ),
    nextIndex: i,
  };
}

/**
 * Safely renders a small, supported subset of Markdown as React elements.
 * Raw HTML is never injected; all model text is rendered as escaped text nodes.
 */
export function MarkdownContent({ content }) {
  const lines = String(content ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n');
  const blocks = [];
  let index = 0;
  let blockKey = 0;

  while (index < lines.length) {
    const line = lines[index];

    if (!line.trim()) {
      index += 1;
      continue;
    }

    const fenceMatch = line.match(/^```\s*([^\s`]*)?\s*$/);

    if (fenceMatch) {
      const language = fenceMatch[1];
      const codeLines = [];
      index += 1;

      while (index < lines.length && !/^```/.test(lines[index])) {
        codeLines.push(lines[index]);
        index += 1;
      }

      if (index < lines.length) {
        index += 1;
      }

      blocks.push(
        <pre key={blockKey} className="ai-code-block">
          <code className={language ? `language-${language}` : undefined}>
            {codeLines.join('\n')}
          </code>
        </pre>
      );
      blockKey += 1;
      continue;
    }

    if (isTableStart(lines, index)) {
      const { table, nextIndex } = parseTable(lines, index);
      blocks.push(
        <div key={blockKey} className="ai-table-wrapper">
          {table}
        </div>
      );
      blockKey += 1;
      index = nextIndex;
      continue;
    }

    const headingMatch = line.match(/^(#{1,6})\s+(.+)$/);

    if (headingMatch) {
      const level = Math.min(headingMatch[1].length + 1, 6);
      const HeadingTag = `h${level}`;
      blocks.push(
        <HeadingTag key={blockKey}>{renderInline(headingMatch[2], blockKey)}</HeadingTag>
      );
      blockKey += 1;
      index += 1;
      continue;
    }

    if (/^\s*(---|\*\*\*|___)\s*$/.test(line)) {
      blocks.push(<hr key={blockKey} />);
      blockKey += 1;
      index += 1;
      continue;
    }

    if (/^\s*>\s?/.test(line)) {
      const quoteLines = [];

      while (index < lines.length && /^\s*>\s?/.test(lines[index])) {
        quoteLines.push(lines[index].replace(/^\s*>\s?/, ''));
        index += 1;
      }

      blocks.push(
        <blockquote key={blockKey}>
          {quoteLines.map((quoteLine, lineIndex) => (
            <p key={lineIndex}>{renderInline(quoteLine, `${blockKey}-${lineIndex}`)}</p>
          ))}
        </blockquote>
      );
      blockKey += 1;
      continue;
    }

    if (/^\s*[-*+]\s+/.test(line)) {
      const items = [];

      while (index < lines.length && /^\s*[-*+]\s+/.test(lines[index])) {
        items.push(lines[index].replace(/^\s*[-*+]\s+/, ''));
        index += 1;
      }

      blocks.push(
        <ul key={blockKey}>
          {items.map((item, itemIndex) => (
            <li key={itemIndex}>{renderInline(item, `${blockKey}-${itemIndex}`)}</li>
          ))}
        </ul>
      );
      blockKey += 1;
      continue;
    }

    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items = [];

      while (index < lines.length && /^\s*\d+[.)]\s+/.test(lines[index])) {
        items.push(lines[index].replace(/^\s*\d+[.)]\s+/, ''));
        index += 1;
      }

      blocks.push(
        <ol key={blockKey}>
          {items.map((item, itemIndex) => (
            <li key={itemIndex}>{renderInline(item, `${blockKey}-${itemIndex}`)}</li>
          ))}
        </ol>
      );
      blockKey += 1;
      continue;
    }

    const paragraphLines = [];

    while (index < lines.length && lines[index].trim() && !isBlockStart(lines[index])) {
      paragraphLines.push(lines[index]);
      index += 1;
    }

    if (paragraphLines.length > 0) {
      blocks.push(<p key={blockKey}>{renderInline(paragraphLines.join('\n'), blockKey)}</p>);
      blockKey += 1;
      continue;
    }

    index += 1;
  }

  return <div className="ai-markdown">{blocks}</div>;
}
