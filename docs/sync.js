// Persist the exact payload before sending it. The writer separately journals each Graph action.
export function createDelivery(store, write) {
  const active = new Map();
  function enqueue(owner, draft) {
    const { captureId, tasks, timeZone, sourceName, sourceUrl, listId } = draft;
    const payload = {
      captureId,
      tasks,
      timeZone,
      sourceName,
      sourceUrl,
      listId,
    };
    return store.enqueue(
      owner,
      JSON.stringify([captureId, listId || ""]),
      payload,
    );
  }
  function attempt(owner, entry) {
    const key = JSON.stringify([owner, entry.id]);
    if (active.has(key)) return active.get(key);
    const operation = Promise.resolve()
      .then(async () => {
        try {
          const saved = await write(owner, entry.payload);
          store.delivered(owner, entry.id);
          return { sync: "synced", saved };
        } catch (error) {
          const code = error.status;
          const retry =
            !code || code >= 500 || [401, 408, 409, 429].includes(code);
          const backoff = Math.max(
            error.retryAfter || 0,
            Math.min(300000, 10000 * 2 ** Math.min(5, entry.attempts)),
          );
          store.defer(owner, entry.id, retry ? Date.now() + backoff : null);
          return {
            sync: retry ? "queued" : "attention",
            saved: null,
            message: error.message,
          };
        }
      })
      .finally(() => active.delete(key));
    active.set(key, operation);
    return operation;
  }
  return {
    hold: (owner, draft) => enqueue(owner, draft),
    async send(owner, draft, auto = true) {
      if (!draft.tasks.length) return { sync: "empty", saved: null };
      if (!auto) return { sync: "preview", saved: null };
      if (!owner) return { sync: "needs_login", saved: null };
      return attempt(owner, enqueue(owner, draft));
    },
    async retry(owner) {
      if (!owner) return [];
      const results = [];
      for (const entry of store.due(owner)) {
        results.push({
          captureId: entry.payload.captureId,
          ...(await attempt(owner, entry)),
        });
      }
      return results;
    },
  };
}
