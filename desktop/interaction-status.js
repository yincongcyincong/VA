export function createInteractionStatus(onChange, now = Date.now) {
  let nextId = 0;
  let latest = null;

  function record(id, stage, code) {
    if (!latest || id !== latest.id || latest.stage === stage && latest.code === code) return;
    const updatedAt = now();
    const event = { stage, at: updatedAt, ...(code && { code }) };
    latest = { ...latest, stage, code, updatedAt, events: [...latest.events, event].slice(-12) };
    onChange(latest);
  }

  return {
    begin(mode, source, stage) {
      const id = ++nextId;
      latest = { id, mode, source, startedAt: now(), events: [] };
      record(id, stage);
      return id;
    },
    record,
    current: () => latest,
    reset() {
      latest = null;
      onChange(null);
    },
  };
}
