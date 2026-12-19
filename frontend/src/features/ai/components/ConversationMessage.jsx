import { useEffect, useRef, useState } from 'react';
import { CheckIcon, CopyIcon, SparkleIcon } from './Icons.jsx';
import { MarkdownContent } from './MarkdownContent.jsx';
import { copyToClipboard } from '../utils/copyToClipboard.js';

export function ConversationMessage({ message }) {
  const [copyState, setCopyState] = useState('idle');
  const resetTimerRef = useRef(null);

  useEffect(() => {
    return () => {
      if (resetTimerRef.current) {
        clearTimeout(resetTimerRef.current);
      }
    };
  }, []);

  if (message.role === 'user') {
    return (
      <li className="ai-message ai-message--user">
        <span className="ai-message__sender">You</span>
        <div className="ai-message__bubble">{message.content}</div>
      </li>
    );
  }

  async function handleCopy() {
    const succeeded = await copyToClipboard(message.content);
    setCopyState(succeeded ? 'copied' : 'failed');

    if (resetTimerRef.current) {
      clearTimeout(resetTimerRef.current);
    }

    resetTimerRef.current = setTimeout(() => setCopyState('idle'), 2000);
  }

  const copyLabel =
    copyState === 'copied'
      ? 'Response copied'
      : copyState === 'failed'
        ? 'Copy failed'
        : 'Copy response';

  return (
    <li className="ai-message ai-message--assistant">
      <div className="ai-message__identity">
        <span className="ai-message__avatar" aria-hidden="true">
          <SparkleIcon className="ai-icon ai-icon--small" />
        </span>
        <span className="ai-message__sender">AI Assistant</span>
      </div>

      <MarkdownContent content={message.content} />

      <div className="ai-message__actions">
        <button
          type="button"
          className={`ai-copy-button ${copyState !== 'idle' ? 'ai-copy-button--done' : ''}`}
          onClick={handleCopy}
          aria-label={copyLabel}
          title={copyLabel}
        >
          {copyState === 'copied' ? (
            <CheckIcon className="ai-icon ai-icon--small" />
          ) : (
            <CopyIcon className="ai-icon ai-icon--small" />
          )}
          <span aria-live="polite">
            {copyState === 'copied' ? 'Copied' : copyState === 'failed' ? 'Copy failed' : 'Copy'}
          </span>
        </button>
      </div>
    </li>
  );
}
