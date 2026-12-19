import { PlusIcon } from './Icons.jsx';

export function AssistantControls({ isMockMode, onNewChat }) {
  return (
    <>
      <span
        className={`ai-status ${isMockMode ? 'ai-status--demo' : 'ai-status--api'}`}
        role="status"
        title={isMockMode ? 'Demo Mode — Simulated Response' : 'API Mode'}
      >
        <span className="ai-status__dot" aria-hidden="true" />
        <span>{isMockMode ? 'Demo Mode — Simulated Response' : 'API Mode'}</span>
      </span>

      <button
        type="button"
        className="ai-new-chat"
        onClick={onNewChat}
        aria-label="Start a new chat"
        title="New Chat"
      >
        <PlusIcon className="ai-icon" />
        <span className="ai-new-chat__label">New Chat</span>
      </button>
    </>
  );
}
