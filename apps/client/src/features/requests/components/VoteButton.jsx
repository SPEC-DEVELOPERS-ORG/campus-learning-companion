export function VoteButton({
  count,
  hasVoted,
  onVote,
  onUnvote,
  pending = false,
  disabled = false,
}) {
  const label = hasVoted ? 'Remove your vote' : 'Vote for this request';

  return (
    <button
      type="button"
      className="vote-button"
      aria-pressed={hasVoted}
      aria-label={`${label} (${count} ${count === 1 ? 'vote' : 'votes'})`}
      onClick={hasVoted ? onUnvote : onVote}
      disabled={pending || disabled}
    >
      <span aria-hidden="true">▲</span>
      <span>{hasVoted ? 'Voted' : 'Vote'}</span>
      <span className="vote-count" aria-hidden="true">
        {count}
      </span>
    </button>
  );
}
