export function EmptyState({
  title = 'Nothing here yet',
  message = 'There is no content to show right now.',
  action = null,
}) {
  return (
    <div className="state state-card">
      <h2 className="state-title">{title}</h2>
      <p className="state-message">{message}</p>
      {action ? <div className="state-action">{action}</div> : null}
    </div>
  );
}
