import { Fragment } from 'react';

const FORBIDDEN_URL_CHAR = /[\p{Cc}\p{Cf}]/u;
const REGEX_INLINE_TOKEN = /(`[^`\n]+`|\*\*[^*\n]+\*\*|__[^_\n]+__|\*[^*\n]+\*|_[^_\n]+_)/y;

function hasForbiddenUrlChar(char) {
  return /\s/u.test(char) || FORBIDDEN_URL_CHAR.test(char);
}

/**
 * Finds a complete inline link starting at `[`. Labels may contain nested
 * bracket groups, but those groups are rendered as plain text inside the
 * label. Destinations must use balanced parentheses so a partial anchor can
 * never be created from ambiguous Markdown.
 */
function findInlineLink(text, startIndex) {
  let label = '';
  let labelDepth = 1;
  let sawNestedBracket = false;
  let i = startIndex + 1;

  for (; i < text.length; i += 1) {
    const char = text[i];

    if (char === '\n') {
      return sawNestedBracket ? { failureEnd: i } : null;
    }

    if (char === '\\' && text[i + 1] === ']') {
      label += ']';
      i += 1;
      continue;
    }

    if (char === '[') {
      labelDepth += 1;
      sawNestedBracket = true;
      label += char;
      continue;
    }

    if (char === ']') {
      labelDepth -= 1;
      if (labelDepth === 0) {
        break;
      }
      label += char;
      continue;
    }

    label += char;
  }

  if (i >= text.length) {
    return sawNestedBracket ? { failureEnd: text.length } : null;
  }
  if (!label || text[i + 1] !== '(') {
    return sawNestedBracket ? { failureEnd: Math.min(i + 2, text.length) } : null;
  }

  let destinationDepth = 1;
  let destination = '';
  let j = i + 2;

  for (; j < text.length; j += 1) {
    const char = text[j];

    if (hasForbiddenUrlChar(char)) {
      return { failureEnd: j + 1 };
    }
    if (char === '(') {
      destinationDepth += 1;
      destination += char;
      continue;
    }
    if (char === ')') {
      destinationDepth -= 1;
      if (destinationDepth === 0) {
        break;
      }
      destination += char;
      continue;
    }
    destination += char;
  }

  if (j >= text.length) {
    return { failureEnd: text.length };
  }

  return {
    raw: text.slice(startIndex, j + 1),
    label,
    destination,
    nextIndex: j + 1,
  };
}

function tokenizeInline(text, allowLinks) {
  const tokens = [];
  let plainStart = 0;
  let i = 0;

  while (i < text.length) {
    if (allowLinks && text[i] === '[') {
      const candidate = findInlineLink(text, i);

      if (candidate?.raw) {
        // Image syntax is intentionally unsupported, so keep the complete
        // expression as literal text instead of turning it into a link.
        if (i > 0 && text[i - 1] === '!') {
          tokens.push({ value: text.slice(plainStart, candidate.nextIndex), link: null });
        } else {
          if (plainStart < i) {
            tokens.push({ value: text.slice(plainStart, i), link: null });
          }
          tokens.push({ value: candidate.raw, link: candidate });
        }
        i = candidate.nextIndex;
        plainStart = i;
        continue;
      }

      if (candidate?.failureEnd && candidate.failureEnd > i) {
        i = candidate.failureEnd;
        continue;
      }
    }

    REGEX_INLINE_TOKEN.lastIndex = i;
    const match = REGEX_INLINE_TOKEN.exec(text);

    if (match) {
      if (plainStart < i) {
        tokens.push({ value: text.slice(plainStart, i), link: null });
      }
      tokens.push({ value: match[0], link: null, markup: true });
      i += match[0].length;
      plainStart = i;
      continue;
    }

    i += 1;
  }

  if (plainStart < text.length) {
    tokens.push({ value: text.slice(plainStart), link: null });
  }

  return tokens;
}

/**
 * Validates a Markdown link destination before it is used as an href. Only
 * absolute, credential-free HTTP(S) URLs are accepted. Returning null makes
 * unsafe or malformed links easy to render as literal text instead.
 */
export function sanitizeMarkdownLinkHref(rawHref) {
  if (typeof rawHref !== 'string') {
    return null;
  }

  if (rawHref !== rawHref.trim() || FORBIDDEN_URL_CHAR.test(rawHref) || /\s/u.test(rawHref)) {
    return null;
  }

  const schemeMatch = /^([a-z][a-z0-9+.-]*):/i.exec(rawHref);
  if (!schemeMatch) {
    return null;
  }

  const scheme = schemeMatch[1].toLowerCase();
  if (scheme !== 'http' && scheme !== 'https') {
    return null;
  }

  let url;
  try {
    url = new URL(rawHref);
  } catch {
    return null;
  }

  if (
    (url.protocol !== 'http:' && url.protocol !== 'https:') ||
    !url.hostname ||
    url.username ||
    url.password
  ) {
    return null;
  }

  return url.href;
}

function renderInline(text, keyPrefix, { allowLinks = true } = {}) {
  return tokenizeInline(String(text), allowLinks).map((token, index) => {
    const key = `${keyPrefix}-${index}`;

    if (token.link) {
      const href = sanitizeMarkdownLinkHref(token.link.destination);

      if (href) {
        return (
          <a key={key} href={href} target="_blank" rel="noopener noreferrer">
            {renderInline(token.link.label, `${key}-label`, { allowLinks: false })}
          </a>
        );
      }

      return <Fragment key={key}>{token.value}</Fragment>;
    }

    const part = token.value;
    if (!token.markup) {
      return <Fragment key={key}>{part}</Fragment>;
    }

    if (part.length > 2 && part.startsWith('`') && part.endsWith('`')) {
      return <code key={key}>{part.slice(1, -1)}</code>;
    }

    if (
      part.length > 4 &&
      ((part.startsWith('**') && part.endsWith('**')) ||
        (part.startsWith('__') && part.endsWith('__'))) &&
      part[2] !== part[1] &&
      part[part.length - 3] !== part[part.length - 2]
    ) {
      return <strong key={key}>{renderInline(part.slice(2, -2), key, { allowLinks })}</strong>;
    }

    if (
      part.length > 2 &&
      ((part.startsWith('*') && part.endsWith('*')) ||
        (part.startsWith('_') && part.endsWith('_'))) &&
      part[1] !== part[0] &&
      part[part.length - 2] !== part[part.length - 1]
    ) {
      return <em key={key}>{renderInline(part.slice(1, -1), key, { allowLinks })}</em>;
    }

    return <Fragment key={key}>{part}</Fragment>;
  });
}

function isBlockStart(line) {
  return (
    /^`{3,}[^`]*$/.test(line) ||
    /^#{1,6}\s+/.test(line) ||
    /^\s*[-*+]\s+/.test(line) ||
    /^\s*\d+[.)]\s+/.test(line) ||
    /^\s*>\s?/.test(line) ||
    /^\s*(---|\*\*\*|___)\s*$/.test(line)
  );
}

function findClosingBacktick(text, startIndex) {
  return text.indexOf('`', startIndex + 1);
}

/**
 * Splits a table row on unescaped pipes while honoring escaped pipes (`\|`)
 * and single-backtick inline code spans. Unmatched backticks are preserved as
 * literal text so they do not hide subsequent table delimiters.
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
      if (inCode) {
        inCode = false;
      } else if (findClosingBacktick(trimmed, i) !== -1) {
        inCode = true;
      }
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
      if (inCode) {
        inCode = false;
      } else if (findClosingBacktick(line, i) !== -1) {
        inCode = true;
      }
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

    const fenceMatch = line.match(/^(`{3,})([^\r\n`]*)$/);

    if (fenceMatch) {
      const openFence = fenceMatch[1];
      const infoString = fenceMatch[2].trim();
      const language = infoString ? infoString.split(/\s+/)[0] : '';
      const closingFencePattern = new RegExp(`^\`{${openFence.length},}[ \\t]*$`);
      const codeLines = [];
      index += 1;

      while (index < lines.length && !closingFencePattern.test(lines[index])) {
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
      const startMatch = line.match(/^\s*(\d+)[.)]\s+/);
      const start = startMatch ? Number.parseInt(startMatch[1], 10) : 1;
      const items = [];

      while (index < lines.length && /^\s*\d+[.)]\s+/.test(lines[index])) {
        items.push(lines[index].replace(/^\s*\d+[.)]\s+/, ''));
        index += 1;
      }

      blocks.push(
        <ol key={blockKey} start={start === 1 ? undefined : start}>
          {items.map((item, itemIndex) => (
            <li key={itemIndex}>{renderInline(item, `${blockKey}-${itemIndex}`)}</li>
          ))}
        </ol>
      );
      blockKey += 1;
      continue;
    }

    const paragraphLines = [];

    while (
      index < lines.length &&
      lines[index].trim() &&
      !isBlockStart(lines[index]) &&
      !isTableStart(lines, index)
    ) {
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
