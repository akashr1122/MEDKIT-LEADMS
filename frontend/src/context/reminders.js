// Keep only opaque reminder IDs and due times, scoped to the signed-in user.
export function newReminders(userId, reminders, initial, seen) {
  if (!reminders.length) return [];
  const key = 'leadflow.reminders.' + userId;
  try {
    const stored = JSON.parse(localStorage.getItem(key) || '[]');
    if (Array.isArray(stored)) stored.forEach(id => seen.add(id));
  } catch { /* In private mode the in-memory set still works. */ }
  const fresh = reminders.filter(f => {
    const id = f.id + ':' + f.dueAt;
    if (seen.has(id)) return false;
    seen.add(id);
    // Existing overdue items remain visible in the schedule and notification bell.
    return !initial || Date.parse(f.dueAt) > Date.now();
  });
  while (seen.size > 500) seen.delete(seen.values().next().value);
  try { localStorage.setItem(key, JSON.stringify([...seen])); } catch { /* Storage unavailable */ }
  return fresh;
}
