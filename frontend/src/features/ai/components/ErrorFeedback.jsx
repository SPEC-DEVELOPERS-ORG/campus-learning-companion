import { AlertCircleIcon } from './Icons.jsx';

export function ErrorFeedback({ message, onRetry, disabled = false }) {
  return (
    <div className="ai-error" role="alert">
      <span className="ai-error__icon" aria-hidden="true">
        <AlertCircleIcon />
      </span>
      <div className="ai-error__content">
        <p className="ai-error__title">Couldn&apos;t generate a response</p>
        <p className="ai-error__message">{message}</p>
      </div>
      <button type="button" className="ai-retry-button" onClick={onRetry} disabled={disabled}>
        Retry
      </button>
    </div>
  );
}
