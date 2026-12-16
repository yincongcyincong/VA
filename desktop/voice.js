export function createVoice() {
  let context;
  let analyser;
  let source;
  const samples = new Float32Array(512);

  async function prepare(id, text, signal, onStart) {
    signal.throwIfAborted();
    let cancel;
    const canceled = new Promise((_, reject) => {
      cancel = () => reject(signal.reason);
      signal.addEventListener('abort', cancel, { once: true });
    });
    const scheduled = new Set();
    let end = 0, started = false;
    let drained;
    function stop() {
      for (const node of scheduled) node.stop();
    }
    function receive(bytes, rate) {
      if (signal.aborted) return;
      ensureContext();
      const samples = new Int16Array(bytes);
      const buffer = context.createBuffer(1, samples.length, rate);
      const channel = buffer.getChannelData(0);
      for (let i = 0; i < samples.length; i++) channel[i] = samples[i] / 32768;
      const node = context.createBufferSource();
      node.buffer = buffer;
      node.connect(analyser);
      scheduled.add(node);
      node.onended = () => {
        node.disconnect();
        scheduled.delete(node);
        if (source === node) source = undefined;
        if (!scheduled.size) drained?.();
      };
      source = node;
      const start = Math.max(end, context.currentTime);
      node.start(start);
      end = start + buffer.duration;
      if (!started) {
        started = true;
        void context.resume();
        onStart();
      }
    }
    signal.addEventListener('abort', stop, { once: true });
    try {
      const response = await Promise.race([window.va.speech(id, text, onStart && receive), canceled]);
      if (!response.streamed) return { audio: await decode(response.audio, signal), warning: response.warning };
      const playback = scheduled.size ? new Promise(resolve => { drained = resolve; }) : Promise.resolve();
      return { playback: Promise.race([playback, canceled]).finally(cleanup),
        remaining: Math.max(0, end - context.currentTime), warning: response.warning };
    } catch (error) {
      stop();
      cleanup();
      throw error;
    } finally {
      if (!started) cleanup();
    }
    function cleanup() {
      signal.removeEventListener('abort', cancel);
      signal.removeEventListener('abort', stop);
    }
  }

  function ensureContext() {
    if (!context) {
      context = new AudioContext();
      analyser = context.createAnalyser();
      analyser.fftSize = samples.length;
      analyser.connect(context.destination);
    }
  }

  async function decode(audio, signal) {
    signal.throwIfAborted();
    ensureContext();
    const buffer = await context.decodeAudioData(audio);
    await context.resume();
    signal.throwIfAborted();
    return buffer;
  }

  function play(buffer, signal) {
    return new Promise((resolve, reject) => {
      signal.throwIfAborted();
      const playing = context.createBufferSource();
      playing.buffer = buffer;
      playing.connect(analyser);
      source = playing;
      const cancel = () => {
        playing.stop();
        reject(signal.reason);
      };
      signal.addEventListener('abort', cancel, { once: true });
      playing.onended = () => {
        if (source === playing) source = undefined;
        playing.disconnect();
        signal.removeEventListener('abort', cancel);
        resolve();
      };
      playing.start();
    });
  }

  function level() {
    if (!source) return 0;
    analyser.getFloatTimeDomainData(samples);
    let energy = 0;
    for (const sample of samples) energy += sample * sample;
    return Math.min(0.95, Math.sqrt(energy / samples.length) * 4.4);
  }

  return { prepare, play, level };
}
