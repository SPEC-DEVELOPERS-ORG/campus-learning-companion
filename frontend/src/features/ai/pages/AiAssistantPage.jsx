import { useCallback, useEffect, useRef, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { useAiAssistant } from '../hooks/useAiAssistant.js';
import { WelcomeSection } from '../components/WelcomeSection.jsx';
import { ConversationMessage } from '../components/ConversationMessage.jsx';
import { TypingIndicator } from '../components/TypingIndicator.jsx';
import { ErrorFeedback } from '../components/ErrorFeedback.jsx';
import { QuestionComposer } from '../components/QuestionComposer.jsx';

export const SCROLL_BOTTOM_THRESHOLD_PX = 48;

/**
 * Returns true when the scroll container is at or near the bottom so new
 * streamed content should keep following the latest message.
 */
export function isNearBottom(
  { scrollTop = 0, scrollHeight = 0, clientHeight = 0 } = {},
  threshold = SCROLL_BOTTOM_THRESHOLD_PX
) {
  return scrollHeight - scrollTop - clientHeight <= threshold;
}

export function AiAssistantPage() {
  const {
    messages,
    isLoading,
    isStreaming,
    isStopping,
    error,
    validationError,
    submitQuestion,
    retry,
    newChat,
    stopGenerating,
    clearValidationError,
  } = useAiAssistant();
  const [draft, setDraft] = useState('');
  const bodyRef = useRef(null);
  const shouldAutoScrollRef = useRef(true);
  const { registerAiActions } = useOutletContext() ?? {};

  const isWelcome = messages.length === 0 && !isLoading && !error;

  const handleScroll = useCallback(() => {
    const body = bodyRef.current;

    if (!body) {
      return;
    }

    shouldAutoScrollRef.current = isNearBottom(body);
  }, []);

  useEffect(() => {
    const body = bodyRef.current;

    if (!body) {
      return;
    }

    if (messages.length === 0 && !isLoading && !error) {
      shouldAutoScrollRef.current = true;
      body.scrollTop = 0;
      return;
    }

    if (shouldAutoScrollRef.current) {
      body.scrollTop = body.scrollHeight;
    }
  }, [messages, isLoading, error]);

  const handleSubmit = useCallback(
    (question) => {
      const accepted = submitQuestion(question);

      if (accepted) {
        shouldAutoScrollRef.current = true;
        setDraft('');
      }
    },
    [submitQuestion]
  );

  const handleDraftChange = useCallback(
    (event) => {
      setDraft(event.target.value);

      if (validationError) {
        clearValidationError();
      }
    },
    [clearValidationError, validationError]
  );

  const handleSelectQuestion = useCallback(
    (question) => {
      setDraft(question);
      clearValidationError();
      document.getElementById('ai-question-input')?.focus();
    },
    [clearValidationError]
  );

  const handleNewChat = useCallback(() => {
    shouldAutoScrollRef.current = true;
    newChat();
    setDraft('');
  }, [newChat]);

  useEffect(() => {
    if (typeof registerAiActions !== 'function') {
      return undefined;
    }

    registerAiActions({ onNewChat: handleNewChat });

    return () => registerAiActions(null);
  }, [registerAiActions, handleNewChat]);

  return (
    <div className="ai-page">
      <div
        ref={bodyRef}
        onScroll={handleScroll}
        className={`ai-body ${isWelcome ? 'ai-body--welcome' : ''}`}
      >
        <div className="ai-body__inner">
          {isWelcome ? (
            <WelcomeSection onSelectQuestion={handleSelectQuestion} />
          ) : (
            <>
              <ul className="ai-messages" aria-label="Conversation" aria-live="polite">
                {messages.map((message) => (
                  <ConversationMessage key={message.id} message={message} />
                ))}
                {isLoading && !isStreaming && !isStopping ? <TypingIndicator /> : null}
              </ul>

              {error && !isLoading ? (
                <ErrorFeedback message={error.message} onRetry={retry} />
              ) : null}
            </>
          )}
        </div>
      </div>

      <div className="ai-composer-region">
        <div className="ai-composer-region__inner">
          <QuestionComposer
            value={draft}
            onChange={handleDraftChange}
            onSubmit={handleSubmit}
            onStop={stopGenerating}
            isLoading={isLoading}
            isStopping={isStopping}
            validationError={validationError}
          />
        </div>
      </div>
    </div>
  );
}
