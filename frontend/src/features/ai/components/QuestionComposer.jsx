import { useEffect, useRef } from 'react';
import { MAX_QUESTION_LENGTH, VALIDATION_MESSAGES } from '../validation.js';
import { AlertCircleIcon, SendIcon } from './Icons.jsx';

export function QuestionComposer({
  value,
  onChange,
  onSubmit,
  onStop,
  isLoading,
  isStopping = false,
  validationError,
}) {
  const textareaRef = useRef(null);
  const trimmedLength = value.trim().length;
  const isOverLimit = trimmedLength > MAX_QUESTION_LENGTH;
  const lengthError = isOverLimit ? VALIDATION_MESSAGES.tooLong : '';
  const feedbackMessage = validationError || lengthError;
  const showCounter = trimmedLength > 3500 || isOverLimit;
  const canSend = !isLoading && trimmedLength > 0 && !isOverLimit;
  const showStop = isLoading && typeof onStop === 'function';

  useEffect(() => {
    const textarea = textareaRef.current;

    if (!textarea) {
      return;
    }

    textarea.style.height = 'auto';
    const nextHeight = Math.min(textarea.scrollHeight, 168);
    textarea.style.height = `${Math.max(nextHeight, 24)}px`;
  }, [value]);

  function handleSubmit(event) {
    event.preventDefault();

    if (isLoading) {
      return;
    }

    onSubmit(value);
  }

  function handleKeyDown(event) {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  }

  const describedBy =
    [feedbackMessage ? 'ai-composer-feedback' : '', showCounter ? 'ai-composer-counter' : '']
      .filter(Boolean)
      .join(' ') || undefined;

  return (
    <form className="ai-composer" onSubmit={handleSubmit} noValidate>
      <label htmlFor="ai-question-input" className="sr-only">
        Ask Nexora a question
      </label>

      <div className={`ai-composer__box ${feedbackMessage ? 'ai-composer__box--invalid' : ''}`}>
        <textarea
          ref={textareaRef}
          id="ai-question-input"
          className="ai-composer__input"
          value={value}
          onChange={onChange}
          onKeyDown={handleKeyDown}
          placeholder={
            isLoading ? 'Generating a response...' : 'Ask a question about your course...'
          }
          rows={1}
          disabled={isLoading}
          aria-invalid={Boolean(feedbackMessage)}
          aria-describedby={describedBy}
        />

        {showStop ? (
          <button
            type="button"
            className="ai-send-button ai-stop-button"
            onClick={onStop}
            disabled={isStopping}
            aria-label={isStopping ? 'Stopping response' : 'Stop generating response'}
            title={isStopping ? 'Stopping response' : 'Stop generating response'}
          >
            {isStopping ? (
              <span className="ai-spinner" aria-hidden="true" />
            ) : (
              <span className="ai-icon ai-stop-icon" aria-hidden="true" />
            )}
            <span className="ai-stop-button__label">
              {isStopping ? 'Stopping...' : 'Stop Generating'}
            </span>
          </button>
        ) : (
          <button
            type="submit"
            className="ai-send-button"
            disabled={!canSend}
            aria-label={isLoading ? 'Generating response' : 'Send question'}
            title={isLoading ? 'Generating response' : 'Send question'}
          >
            {isLoading ? (
              <span className="ai-spinner" aria-hidden="true" />
            ) : (
              <SendIcon className="ai-icon" />
            )}
            <span className="ai-send-button__label">Send</span>
          </button>
        )}
      </div>

      <div className="ai-composer__meta">
        <p
          id="ai-composer-feedback"
          className={`ai-composer__feedback ${feedbackMessage ? 'ai-composer__feedback--visible' : ''}`}
          role={feedbackMessage ? 'alert' : undefined}
        >
          {feedbackMessage ? (
            <>
              <AlertCircleIcon className="ai-icon ai-icon--small" />
              <span>{feedbackMessage}</span>
            </>
          ) : null}
        </p>

        {showCounter ? (
          <span
            id="ai-composer-counter"
            className={`ai-composer__counter ${isOverLimit ? 'ai-composer__counter--over' : ''}`}
          >
            {trimmedLength.toLocaleString()} / 4,000
          </span>
        ) : null}
      </div>
    </form>
  );
}
