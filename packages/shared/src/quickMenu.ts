export function moveShortcut(ids: readonly string[], from: string, to: string) {
  const index = ids.indexOf(to);
  if (index < 0 || from === to || !ids.includes(from)) return ids;
  const next = ids.filter((id) => id !== from);
  next.splice(index, 0, from);
  return next;
}

export function toggleShortcut(ids: readonly string[], id: string) {
  return ids.includes(id) ? ids.filter((key) => key !== id) : [...ids, id];
}
