class AgentPcmProcessor extends AudioWorkletProcessor {
  // Signed 16-bit mono PCM at 16 kHz, sent in 40 ms batches.
  bytes = new ArrayBuffer(1280);
  pcm = new DataView(this.bytes);
  offset = 0;

  process(inputs) {
    const samples = inputs[0]?.[0];
    if (!samples) return true;
    for (const sample of samples) {
      const value = Math.max(-1, Math.min(1, sample));
      this.pcm.setInt16(this.offset, value * (value < 0 ? 32768 : 32767), true);
      this.offset += 2;
      if (this.offset === this.bytes.byteLength) {
        this.port.postMessage(this.bytes, [this.bytes]);
        this.bytes = new ArrayBuffer(1280);
        this.pcm = new DataView(this.bytes);
        this.offset = 0;
      }
    }
    return true;
  }
}

registerProcessor('va-agent-pcm', AgentPcmProcessor);
