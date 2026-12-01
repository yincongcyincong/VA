// Keep capture in Chromium so its echo canceller can use VA's playback as a reference.
export function createAgentMicrophone({ write, lost }) {
  let current;

  function stop(id) {
    if (current?.id !== id) return;
    const input = current;
    current = undefined;
    input.worklet?.port.close();
    input.stream?.getTracks().forEach(track => track.stop());
    if (input.context) void input.context.close().catch(() => {});
  }

  return {
    async start(id) {
      if (current) stop(current.id);
      const input = { id };
      current = input;
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: { exact: true }, noiseSuppression: true, autoGainControl: false },
        });
        if (current !== input) {
          stream.getTracks().forEach(track => track.stop());
          return false;
        }
        input.stream = stream;
        const [track] = stream.getAudioTracks();
        if (track?.getSettings().echoCancellation !== true || track.readyState !== 'live') return false;
        track.addEventListener('ended', () => {
          if (current !== input) return;
          stop(id);
          lost(id);
        }, { once: true });
        input.context = new AudioContext({ sampleRate: 16000 });
        await input.context.audioWorklet.addModule(new URL('./agent-pcm-worklet.js', import.meta.url));
        if (current !== input) return false;
        input.worklet = new AudioWorkletNode(input.context, 'va-agent-pcm', {
          channelCount: 1, channelCountMode: 'explicit',
        });
        input.worklet.addEventListener('processorerror', () => {
          if (current !== input) return;
          stop(id);
          lost(id);
        }, { once: true });
        const source = input.context.createMediaStreamSource(stream);
        input.worklet.port.onmessage = event => {
          if (current === input) write(id, event.data);
        };
        // The worklet outputs silence. Only the echo-cancelled PCM goes to recognition.
        source.connect(input.worklet).connect(input.context.destination);
        await input.context.resume();
        if (current !== input) return false;
        return true;
      } catch {
        return false;
      } finally {
        if (current === input && input.context?.state !== 'running') stop(id);
      }
    },
    stop,
  };
}
