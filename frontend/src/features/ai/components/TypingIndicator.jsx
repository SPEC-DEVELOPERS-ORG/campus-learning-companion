import { SparkleIcon } from './Icons.jsx';

export function TypingIndicator() {
  return (
    <li className="ai-message ai-message--assistant ai-typing" role="status" aria-live="polite">
      <div className="ai-message__identity">
        <span className="ai-message__avatar" aria-hidden="true">
          <SparkleIcon className="ai-icon ai-icon--small" />
        </span>
        <span className="ai-message__sender">AI Assistant</span>
      </div>

      <div className="ai-typing__row">
        <span className="ai-typing__dots" aria-hidden="true">
          <span className="ai-typing__dot" />
          <span className="ai-typing__dot" />
          <span className="ai-typing__dot" />
        </span>
        <span className="ai-typing__text">Generating your response...</span>
      </div>
    </li>
  );
}
