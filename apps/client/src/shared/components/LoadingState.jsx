export function LoadingState({ label = 'Loading…', fullPage = false }) {
  return (
    <div className={fullPage ? 'state state-page' : 'state'} role="status" aria-live="polite">
      <div className="spinner" aria-hidden="true" />
      <p className="state-message">{label}</p>
    </div>
  );
}
