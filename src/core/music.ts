export interface Track {
  title: string;
  artist: string;
  src: string;
}

export const TRACKS: Track[] = [
  {
    title: 'Jingle Bells',
    artist: 'Ulli Bögershausen',
    src: './audio/jingle-bells.mp3',
  },
  {
    title: 'We Wish You a Merry Christmas',
    artist: 'Ulli Bögershausen',
    src: './audio/we-wish-you-a-merry-christmas.mp3',
  },
];

export interface MusicState {
  enabled: boolean;
  loading: boolean;
  trackIndex: number;
  volume: number;
  error: string | null;
}

export interface AudioLevels {
  overall: number;
  bass: number;
  treble: number;
}

type StateListener = (state: MusicState) => void;

export function wrapTrackIndex(index: number, length = TRACKS.length): number {
  if (length <= 0) return 0;
  return ((index % length) + length) % length;
}

export class MusicController {
  private readonly audio = new Audio();
  private readonly listener: StateListener;
  private readonly frequencyData = new Uint8Array(128);
  private audioContext: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private source: MediaElementAudioSourceNode | null = null;
  private sfxEnabled = true;
  private state: MusicState = {
    enabled: false,
    loading: false,
    trackIndex: 0,
    volume: 0.72,
    error: null,
  };

  constructor(listener: StateListener) {
    this.listener = listener;
    this.audio.preload = 'none';
    this.audio.volume = this.state.volume;
    this.audio.addEventListener('ended', this.handleEnded);
    this.audio.addEventListener('play', this.handlePlay);
    this.audio.addEventListener('pause', this.handlePause);
    this.audio.addEventListener('error', this.handleError);
  }

  getState(): MusicState {
    return { ...this.state };
  }

  async unlock(): Promise<void> {
    try {
      await this.ensureAudioGraph();
    } catch {}
  }

  async play(): Promise<boolean> {
    if (this.state.enabled) return true;
    return this.playCurrent();
  }

  pause(): void {
    this.audio.pause();
  }

  async toggle(): Promise<void> {
    if (this.state.enabled) {
      this.pause();
      return;
    }
    await this.playCurrent();
  }

  async playCurrent(): Promise<boolean> {
    const track = TRACKS[this.state.trackIndex];
    if (!track) return false;

    this.audio.preload = 'auto';
    const resolvedSrc = new URL(track.src, document.baseURI).href;
    if (this.audio.src !== resolvedSrc) {
      this.audio.src = resolvedSrc;
      this.audio.load();
    }

    this.setState({ loading: true, error: null });
    try {
      await this.ensureAudioGraph();
      await this.audio.play();
      this.setState({ enabled: true, loading: false, error: null });
      return true;
    } catch {
      this.setState({
        enabled: false,
        loading: false,
        error: '浏览器没有允许自动播放，请点击音乐按钮开始。',
      });
      return false;
    }
  }

  async next(): Promise<boolean> {
    return this.changeTrack(1);
  }

  async previous(): Promise<boolean> {
    return this.changeTrack(-1);
  }

  async selectTrack(index: number): Promise<void> {
    const wrapped = wrapTrackIndex(index);
    const shouldResume = this.state.enabled;
    this.setState({ trackIndex: wrapped });
    if (shouldResume) await this.playCurrent();
  }

  setVolume(volume: number): void {
    const safeVolume = Math.min(1, Math.max(0, volume));
    this.audio.volume = safeVolume;
    this.setState({ volume: safeVolume });
  }

  setSfxEnabled(enabled: boolean): void {
    this.sfxEnabled = enabled;
  }

  sampleLevels(nowSeconds = performance.now() / 1000): AudioLevels {
    if (!this.state.enabled || !this.analyser) {
      const beat = this.state.enabled ? 0.16 + 0.1 * Math.abs(Math.sin(nowSeconds * 3.1)) : 0;
      return { overall: beat, bass: beat, treble: beat * 0.65 };
    }

    this.analyser.getByteFrequencyData(this.frequencyData as Uint8Array<ArrayBuffer>);
    let bass = 0;
    let treble = 0;
    for (let index = 1; index < 13; index += 1) {
      bass += this.frequencyData[index] ?? 0;
    }
    for (let index = 13; index < 58; index += 1) {
      treble += this.frequencyData[index] ?? 0;
    }
    bass /= 12 * 255;
    treble /= 45 * 255;
    const overall = Math.min(1, bass * 0.68 + treble * 0.5 + 0.05);
    return { overall, bass, treble };
  }

  playSpark(intensity = 1): void {
    if (!this.sfxEnabled) return;
    const context = this.audioContext;
    if (!context) return;

    const duration = 0.24 + Math.min(0.3, intensity * 0.12);
    const frameCount = Math.floor(context.sampleRate * duration);
    const buffer = context.createBuffer(1, frameCount, context.sampleRate);
    const channel = buffer.getChannelData(0);
    for (let index = 0; index < frameCount; index += 1) {
      const decay = Math.pow(1 - index / frameCount, 2.7);
      channel[index] = (Math.random() * 2 - 1) * decay;
    }

    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const gain = context.createGain();
    source.buffer = buffer;
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1500 + intensity * 800, context.currentTime);
    filter.frequency.exponentialRampToValueAtTime(260, context.currentTime + duration);
    filter.Q.value = 0.55;
    gain.gain.setValueAtTime(0.045 + intensity * 0.045, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + duration);
    source.connect(filter).connect(gain).connect(context.destination);
    source.start();
  }

  dispose(): void {
    this.audio.removeEventListener('ended', this.handleEnded);
    this.audio.removeEventListener('play', this.handlePlay);
    this.audio.removeEventListener('pause', this.handlePause);
    this.audio.removeEventListener('error', this.handleError);
    this.audio.pause();
    this.source?.disconnect();
    this.audioContext?.close();
  }

  private async changeTrack(delta: number): Promise<boolean> {
    const nextIndex = wrapTrackIndex(this.state.trackIndex + delta);
    this.setState({ trackIndex: nextIndex });
    if (this.state.enabled) return this.playCurrent();
    return false;
  }

  private async ensureAudioGraph(): Promise<void> {
    if (!this.audioContext) {
      const AudioContextClass = window.AudioContext ?? window.webkitAudioContext;
      if (!AudioContextClass) return;
      this.audioContext = new AudioContextClass();
    }
    if (this.audioContext.state === 'suspended') {
      await this.audioContext.resume();
    }
    if (!this.analyser) {
      this.analyser = this.audioContext.createAnalyser();
      this.analyser.fftSize = 256;
      this.analyser.smoothingTimeConstant = 0.82;
    }
    if (!this.source) {
      try {
        this.source = this.audioContext.createMediaElementSource(this.audio);
        this.source.connect(this.analyser).connect(this.audioContext.destination);
      } catch {
        this.source = null;
      }
    }
  }

  private readonly handleEnded = (): void => {
    void this.changeTrack(1);
  };

  private readonly handlePlay = (): void => {
    this.setState({ enabled: true, loading: false, error: null });
  };

  private readonly handlePause = (): void => {
    if (this.state.enabled) this.setState({ enabled: false });
  };

  private readonly handleError = (): void => {
    if (!this.audio.src) return;
    this.setState({
      enabled: false,
      loading: false,
      error: '音乐暂时无法播放，请检查音频资源后重试。',
    });
  };

  private setState(patch: Partial<MusicState>): void {
    this.state = { ...this.state, ...patch };
    this.listener(this.getState());
  }
}

declare global {
  interface Window {
    webkitAudioContext?: typeof AudioContext;
  }
}
