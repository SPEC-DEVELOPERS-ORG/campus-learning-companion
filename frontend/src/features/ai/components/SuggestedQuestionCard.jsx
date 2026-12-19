export function SuggestedQuestionCard({ icon, title, description, question, onSelect }) {
  return (
    <button
      type="button"
      className="ai-suggestion-card"
      onClick={() => onSelect(question)}
      title={question}
    >
      <span className="ai-suggestion-card__icon" aria-hidden="true">
        {icon}
      </span>
      <span className="ai-suggestion-card__content">
        <span className="ai-suggestion-card__title">{title}</span>
        <span className="ai-suggestion-card__description">{description}</span>
      </span>
      <span className="sr-only">Use this example question: {question}</span>
    </button>
  );
}
