export function RefetchMark({ active }: { active: boolean }) {
  if (!active) return null;
  return <span className="refetch-mark" aria-hidden="true" />;
}
