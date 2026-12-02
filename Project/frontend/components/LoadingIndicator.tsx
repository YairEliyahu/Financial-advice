export function LoadingIndicator({ label = 'טוען' }: { label?: string }) {
  return (
    <p className="loading-status" role="status" aria-live="polite">
      <span>{label}</span>
      <span className="loading-dots" aria-hidden="true">
        <span />
        <span />
        <span />
      </span>
    </p>
  );
}
