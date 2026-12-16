import { createHash } from 'node:crypto';

export function createSpeechCache({ maxBytes = 24 * 1024 * 1024, maxEntries = 100 } = {}) {
  const entries = new Map();
  let bytes = 0;
  const preparing = new Map();

  async function get(text, settings, signal, synthesize, prefetch, onPcm) {
    signal.throwIfAborted();
    // The key includes the voice, style and account, and retains neither text nor credentials.
    const key = createHash('sha256').update(JSON.stringify([text, settings])).digest('hex');
    const cached = entries.get(key);
    if (cached) {
      entries.delete(key);
      entries.set(key, cached);
      return { audio: cached, cached: true };
    }

    const pending = preparing.get(key);
    if (pending) {
      if (prefetch) return pending.result;
      const cancel = () => pending.controller.abort(signal.reason);
      signal.addEventListener('abort', cancel, { once: true });
      let audible = false;
      try {
        if (onPcm) {
          pending.receive = (pcm, rate) => { onPcm(pcm, rate); audible = true; };
          for (const [pcm, rate] of pending.chunks) pending.receive(pcm, rate);
          pending.chunks.length = 0;
        }
        const result = await pending.result;
        signal.throwIfAborted();
        return { ...result, cached: true };
      } catch (error) {
        signal.throwIfAborted();
        if (audible) throw error;
        // A failed speculative request must not suppress normal synthesis.
      } finally {
        signal.removeEventListener('abort', cancel);
      }
    }
    if (!prefetch) return generate(key, signal, () => synthesize(onPcm));
    const entry = { controller: prefetch, chunks: [] };
    const collect = (pcm, rate) => {
      if (entry.receive) entry.receive(pcm, rate);
      else entry.chunks.push([pcm, rate]);
    };
    entry.result = generate(key, signal, () => synthesize(collect)).finally(() => preparing.delete(key));
    preparing.set(key, entry);
    return entry.result;
  }

  async function generate(key, signal, synthesize) {
    const audio = await synthesize();
    signal.throwIfAborted();
    if (audio.byteLength <= maxBytes && maxEntries > 0) {
      bytes += audio.byteLength - (entries.get(key)?.byteLength ?? 0);
      entries.delete(key);
      entries.set(key, audio);
      while (bytes > maxBytes || entries.size > maxEntries) {
        const [oldest, value] = entries.entries().next().value;
        bytes -= value.byteLength;
        entries.delete(oldest);
      }
    }
    return { audio, cached: false };
  }

  return { get };
}
