/**
 * Gerador leve de som ambiente offline via Web Audio API (zero arquivos externos).
 * Suporta:
 * - 'rain': chuva suave (ruído filtrado com modulação orgânica)
 * - 'brown': ruído marrom profundo (ótimo para leitura e programação)
 * - 'pink': ruído rosa equilibrado (abafa ruídos externos)
 */

export type AmbientKind = 'off' | 'rain' | 'brown' | 'pink'

export const AMBIENT_OPTIONS: { id: AmbientKind; label: string }[] = [
  { id: 'off', label: 'Desligado' },
  { id: 'rain', label: 'Chuva' },
  { id: 'brown', label: 'Ruído Marrom' },
  { id: 'pink', label: 'Ruído Rosa' },
]

class AmbientEngine {
  private ctx: AudioContext | null = null
  private gain: GainNode | null = null
  private source: AudioBufferSourceNode | null = null
  private lfo: OscillatorNode | null = null
  private kind: AmbientKind = 'off'
  private volume = 0.35
  private paused = false

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext()
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume()
    }
    return this.ctx
  }

  private createNoiseBuffer(ctx: AudioContext, kind: Exclude<AmbientKind, 'off'>): AudioBuffer {
    const sampleRate = ctx.sampleRate
    const length = sampleRate * 4 // 4 segundos em loop contínuo
    const buffer = ctx.createBuffer(2, length, sampleRate)

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch)
      if (kind === 'brown') {
        let last = 0
        for (let i = 0; i < length; i++) {
          const white = Math.random() * 2 - 1
          last = (last + 0.02 * white) / 1.02
          data[i] = last * 3.2
        }
      } else if (kind === 'pink') {
        let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0
        for (let i = 0; i < length; i++) {
          const white = Math.random() * 2 - 1
          b0 = 0.99886 * b0 + white * 0.0555179
          b1 = 0.99332 * b1 + white * 0.0750759
          b2 = 0.96900 * b2 + white * 0.1538520
          b3 = 0.86650 * b3 + white * 0.3104856
          b4 = 0.55000 * b4 + white * 0.5329522
          b5 = -0.7616 * b5 - white * 0.0168980
          data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.09
          b6 = white * 0.115926
        }
      } else {
        // Chuva: ruído rosa suave com micro-gotas sutis
        let b0 = 0, b1 = 0, b2 = 0
        for (let i = 0; i < length; i++) {
          const white = Math.random() * 2 - 1
          b0 = 0.997 * b0 + white * 0.06
          b1 = 0.985 * b1 + white * 0.11
          b2 = 0.950 * b2 + white * 0.18
          const drop = Math.random() < 0.0008 ? (Math.random() * 0.45 - 0.225) : 0
          data[i] = (b0 + b1 + b2) * 0.22 + drop
        }
      }
    }
    return buffer
  }

  private stopNodes() {
    try {
      this.source?.stop()
      this.source?.disconnect()
    } catch {
      /* já parado */
    }
    try {
      this.lfo?.stop()
      this.lfo?.disconnect()
    } catch {
      /* já parado */
    }
    this.source = null
    this.lfo = null
  }

  setKind(next: AmbientKind) {
    if (next === this.kind && (next === 'off' || this.source)) return
    this.kind = next
    this.stopNodes()
    if (next === 'off') return

    try {
      const ctx = this.ensureContext()
      const buffer = this.createNoiseBuffer(ctx, next)
      const src = ctx.createBufferSource()
      src.buffer = buffer
      src.loop = true

      const gain = ctx.createGain()
      const targetGain = this.paused ? 0.0001 : Math.max(0.001, this.volume * 0.45)
      gain.gain.setValueAtTime(0.0001, ctx.currentTime)
      gain.gain.exponentialRampToValueAtTime(targetGain, ctx.currentTime + 0.35)

      if (next === 'rain') {
        const bp = ctx.createBiquadFilter()
        bp.type = 'bandpass'
        bp.frequency.value = 950
        bp.Q.value = 0.55

        // Modulação bem lenta imitando o vento/chuva
        const lfo = ctx.createOscillator()
        const lfoGain = ctx.createGain()
        lfo.frequency.value = 0.12
        lfoGain.gain.value = 260
        lfo.connect(lfoGain).connect(bp.frequency)
        lfo.start()
        this.lfo = lfo

        src.connect(bp).connect(gain).connect(ctx.destination)
      } else if (next === 'brown') {
        const lp = ctx.createBiquadFilter()
        lp.type = 'lowpass'
        lp.frequency.value = 420
        src.connect(lp).connect(gain).connect(ctx.destination)
      } else {
        const lp = ctx.createBiquadFilter()
        lp.type = 'lowpass'
        lp.frequency.value = 1800
        src.connect(lp).connect(gain).connect(ctx.destination)
      }

      src.start()
      this.source = src
      this.gain = gain
    } catch {
      /* áudio indisponível */
    }
  }

  setVolume(vol01: number) {
    this.volume = Math.max(0, Math.min(1, vol01))
    if (this.gain && this.ctx && !this.paused) {
      this.gain.gain.setTargetAtTime(Math.max(0.0001, this.volume * 0.45), this.ctx.currentTime, 0.05)
    }
  }

  setPaused(paused: boolean) {
    if (this.paused === paused) return
    this.paused = paused
    if (this.gain && this.ctx) {
      const target = paused ? 0.0001 : Math.max(0.0001, this.volume * 0.45)
      this.gain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.15)
    }
  }

  getKind(): AmbientKind {
    return this.kind
  }

  getVolume(): number {
    return this.volume
  }
}

export const ambientAudio = new AmbientEngine()
