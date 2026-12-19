import { useCallback, useEffect, useRef, useState } from 'react';
import { askAssistant } from '../api/aiService.js';
import { validateQuestion } from '../validation.js';

function getSafeErrorMessage(error) {
  if (!error?.isApiError) {
    return 'Something went wrong while generating a response. Please try again.';
  }

  switch (error.code) {
    case 'AI_PROVIDER_ERROR':
      return 'The AI service is temporarily unavailable. Please try again.';
    case 'AI_UNAVAILABLE':
      return 'The AI Assistant is not available in this environment.';
    case 'VALIDATION_ERROR':
      return error.message || 'A valid question is required.';
    case 'INVALID_RESPONSE':
      return 'The AI service returned an unexpected response. Please try again.';
    case 'NETWORK_ERROR':
      return 'Unable to reach the AI service. Please check your connection and try again.';
    default:
      return 'Something went wrong while generating a response. Please try again.';
  }
}

export function useAiAssistant() {
  const [messages, setMessages] = useState([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState(null);
  const [validationError, setValidationError] = useState('');

  const requestInFlightRef = useRef(false);
  const activeRequestIdRef = useRef(0);
  const abortControllerRef = useRef(null);
  const messageCounterRef = useRef(0);

  const createMessage = useCallback((role, content) => {
    messageCounterRef.current += 1;
    return {
      id: `ai-message-${messageCounterRef.current}`,
      role,
      content,
    };
  }, []);

  const runRequest = useCallback(
    async (question) => {
      activeRequestIdRef.current += 1;
      const requestId = activeRequestIdRef.current;

      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;
      requestInFlightRef.current = true;
      setIsLoading(true);
      setError(null);

      try {
        const { answer } = await askAssistant(question, { signal: controller.signal });

        if (activeRequestIdRef.current !== requestId) {
          return;
        }

        setMessages((previous) => [...previous, createMessage('assistant', answer)]);
      } catch (requestError) {
        if (activeRequestIdRef.current !== requestId) {
          return;
        }

        if (requestError?.code === 'REQUEST_ABORTED' || requestError?.name === 'AbortError') {
          return;
        }

        setError({
          message: getSafeErrorMessage(requestError),
          question,
        });
      } finally {
        if (activeRequestIdRef.current === requestId) {
          requestInFlightRef.current = false;
          abortControllerRef.current = null;
          setIsLoading(false);
        }
      }
    },
    [createMessage]
  );

  const submitQuestion = useCallback(
    (rawQuestion) => {
      if (requestInFlightRef.current) {
        return false;
      }

      const validation = validateQuestion(rawQuestion);

      if (!validation.valid) {
        setValidationError(validation.message);
        return false;
      }

      setValidationError('');
      setMessages((previous) => [...previous, createMessage('user', validation.value)]);
      void runRequest(validation.value);
      return true;
    },
    [createMessage, runRequest]
  );

  const retry = useCallback(() => {
    if (requestInFlightRef.current || !error?.question) {
      return;
    }

    setValidationError('');
    void runRequest(error.question);
  }, [error, runRequest]);

  const newChat = useCallback(() => {
    activeRequestIdRef.current += 1;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    requestInFlightRef.current = false;
    setMessages([]);
    setIsLoading(false);
    setError(null);
    setValidationError('');
  }, []);

  const clearValidationError = useCallback(() => {
    setValidationError('');
  }, []);

  useEffect(() => {
    return () => {
      activeRequestIdRef.current += 1;
      abortControllerRef.current?.abort();
    };
  }, []);

  return {
    messages,
    isLoading,
    error,
    validationError,
    submitQuestion,
    retry,
    newChat,
    clearValidationError,
  };
}
