// AudioContext runs at 16 kHz. Copy only actual input, never to the speaker.
class VoiceFrames extends AudioWorkletProcessor {
  constructor() {
    super()
    this.block = new Int16Array(1600)
    this.n = 0
    this.port.onmessage = () => {
      this.flush()
      this.port.postMessage(null)
      this.done = true
    }
  }
  flush() {
    if (!this.n) return
    const data = this.block.slice(0, this.n).buffer
    this.port.postMessage(data, [data])
    this.n = 0
  }
  process(inputs) {
    if (this.done) return false
    const mono = inputs[0][0]
    if (mono)
      for (const s of mono) {
        this.block[this.n++] = Math.round(Math.max(-1, Math.min(1, s)) * 32767)
        if (this.n === this.block.length) this.flush()
      }
    return true
  }
}
registerProcessor('voice-frames', VoiceFrames)
