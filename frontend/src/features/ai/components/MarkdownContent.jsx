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
