import { useCallback, useEffect, useRef, useState } from 'react';
import { askAssistantStream } from '../api/aiService.js';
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
  const [isStreaming, setIsStreaming] = useState(false);
  const [isStopping, setIsStopping] = useState(false);
  const [error, setError] = useState(null);
  const [validationError, setValidationError] = useState('');

  const requestInFlightRef = useRef(false);
  const activeRequestIdRef = useRef(0);
  const abortControllerRef = useRef(null);
  const stopRequestedRef = useRef(false);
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
      stopRequestedRef.current = false;
      setIsLoading(true);
      setIsStreaming(false);
      setIsStopping(false);
      setError(null);

      let assistantMessageId = null;
      let streamErrorCode = null;

      const handleStreamEvent = (event) => {
        if (
          activeRequestIdRef.current !== requestId ||
          controller.signal.aborted ||
          stopRequestedRef.current
        ) {
          return;
        }

        if (event?.event === 'error') {
          streamErrorCode =
            typeof event?.data?.code === 'string' ? event.data.code : 'AI_PROVIDER_ERROR';
          return;
        }

        if (event?.event !== 'token') {
          return;
        }

        const text = event?.data?.text;
        if (typeof text !== 'string' || text.length === 0) {
          return;
        }

        if (!assistantMessageId) {
          const message = createMessage('assistant', text);
          assistantMessageId = message.id;
          setIsStreaming(true);
          setMessages((previous) => [...previous, message]);
          return;
        }

        setMessages((previous) =>
          previous.map((message) =>
            message.id === assistantMessageId
              ? { ...message, content: message.content + text }
              : message
          )
        );
      };

      try {
        const result = await askAssistantStream(question, {
          signal: controller.signal,
          onEvent: handleStreamEvent,
        });

        if (
          activeRequestIdRef.current !== requestId ||
          controller.signal.aborted ||
          stopRequestedRef.current
        ) {
          return;
        }

        if (result?.terminal === 'error') {
          const streamError = new Error('The AI service returned an error event.');
          streamError.isApiError = true;
          streamError.code = streamErrorCode || 'AI_PROVIDER_ERROR';
          throw streamError;
        }

        const streamedAnswer =
          result && typeof result === 'object' && typeof result.answer === 'string'
            ? result.answer
            : '';
        const finalAnswer = streamedAnswer.trim();

        if (!finalAnswer) {
          throw new Error('AI provider returned an empty streamed answer.');
        }

        if (!assistantMessageId) {
          const message = createMessage('assistant', finalAnswer);
          assistantMessageId = message.id;
          setMessages((previous) => [...previous, message]);
        } else {
          setMessages((previous) =>
            previous.map((message) =>
              message.id === assistantMessageId ? { ...message, content: finalAnswer } : message
            )
          );
        }
      } catch (requestError) {
        if (activeRequestIdRef.current !== requestId) {
          return;
        }

        if (
          controller.signal.aborted ||
          stopRequestedRef.current ||
          requestError?.code === 'REQUEST_ABORTED' ||
          requestError?.name === 'AbortError'
        ) {
          return;
        }

        if (assistantMessageId) {
          const failedMessageId = assistantMessageId;
          setMessages((previous) =>
            previous.filter((message) => message.id !== failedMessageId)
          );
        }

        setError({
          message: getSafeErrorMessage(requestError),
          question,
        });
      } finally {
        if (activeRequestIdRef.current === requestId) {
          requestInFlightRef.current = false;
          abortControllerRef.current = null;
          stopRequestedRef.current = false;
          setIsLoading(false);
          setIsStreaming(false);
          setIsStopping(false);
        }
      }
    },
    [createMessage]
  );

  const submitQuestion = useCallback(
    (rawQuestion) => {
      if (requestInFlightRef.current || stopRequestedRef.current) {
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
    if (requestInFlightRef.current || stopRequestedRef.current || !error?.question) {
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
    stopRequestedRef.current = false;
    setMessages([]);
    setIsLoading(false);
    setIsStreaming(false);
    setIsStopping(false);
    setError(null);
    setValidationError('');
  }, []);

  const stopGenerating = useCallback(() => {
    const controller = abortControllerRef.current;

    if (
      !requestInFlightRef.current ||
      !controller ||
      stopRequestedRef.current ||
      controller.signal.aborted
    ) {
      return false;
    }

    stopRequestedRef.current = true;
    setIsStopping(true);
    controller.abort();
    return true;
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
    isStreaming,
    isStopping,
    error,
    validationError,
    submitQuestion,
    retry,
    newChat,
    stopGenerating,
    clearValidationError,
  };
}
