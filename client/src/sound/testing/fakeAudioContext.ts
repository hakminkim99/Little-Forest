/**
 * 테스트 전용 가짜 AudioContext (Node 에는 소리 장치가 없다).
 * 실제로 소리를 내지 않고, 어떤 노드를 만들고 어떤 값을 예약했는지만 기록한다.
 * → "소리가 실제로 들리는가"는 브라우저에서 귀로 따로 확인해야 한다.
 */
type Event = [kind: string, value: number, time: number];

export class FakeParam {
  events: Event[] = [];
  constructor(public value = 0) {}
  setValueAtTime(v: number, t: number) {
    this.events.push(['set', v, t]);
    this.value = v;
    return this;
  }
  linearRampToValueAtTime(v: number, t: number) {
    this.events.push(['linear', v, t]);
    this.value = v;
    return this;
  }
  exponentialRampToValueAtTime(v: number, t: number) {
    this.events.push(['exp', v, t]);
    this.value = v;
    return this;
  }
  setTargetAtTime(v: number, t: number) {
    this.events.push(['target', v, t]);
    this.value = v;
    return this;
  }
  cancelScheduledValues(t: number) {
    this.events.push(['cancel', 0, t]);
    return this;
  }
  /** 마지막으로 향하는 값 */
  get last(): number {
    return this.events.length ? this.events[this.events.length - 1][1] : this.value;
  }
}

export class FakeNode {
  outputs: FakeNode[] = [];
  disconnected = false;
  constructor(public kind: string) {}
  connect<T>(n: T): T {
    this.outputs.push(n as unknown as FakeNode);
    return n;
  }
  disconnect() {
    this.outputs = [];
    this.disconnected = true;
  }
}

export class FakeGain extends FakeNode {
  gain = new FakeParam(1);
  constructor() {
    super('gain');
  }
}

export class FakeOscillator extends FakeNode {
  type = 'sine';
  frequency = new FakeParam(440);
  detune = new FakeParam(0);
  startAt: number | null = null;
  stopAt: number | null = null;
  onended: (() => void) | null = null;
  constructor() {
    super('oscillator');
  }
  start(t = 0) {
    this.startAt = t;
  }
  stop(t = 0) {
    this.stopAt = t;
  }
  /** 소리가 끝났다고 알림 (브라우저가 하는 일 흉내) */
  end() {
    this.onended?.();
  }
}

export class FakeFilter extends FakeNode {
  type = 'lowpass';
  frequency = new FakeParam(350);
  Q = new FakeParam(1);
  constructor() {
    super('filter');
  }
}

export class FakeCompressor extends FakeNode {
  threshold = new FakeParam(-24);
  knee = new FakeParam(30);
  ratio = new FakeParam(12);
  attack = new FakeParam(0.003);
  release = new FakeParam(0.25);
  constructor() {
    super('compressor');
  }
}

export class FakeBufferSource extends FakeNode {
  buffer: unknown = null;
  loop = false;
  loopStart = 0;
  loopEnd = 0;
  started = false;
  startAt: number | null = null;
  startOffset = 0;
  stopAt: number | null = null;
  onended: (() => void) | null = null;
  constructor() {
    super('bufferSource');
  }
  start(t = 0, offset = 0) {
    this.started = true;
    this.startAt = t;
    this.startOffset = offset;
  }
  stop(t = 0) {
    this.stopAt = t;
  }
}

/** 업데이트 25-A: 음원 파일을 푼 결과 흉내 (채널 데이터를 그대로 들고 있음) */
export function fakeAudioBuffer(channels: Float32Array[], sampleRate = 8000) {
  const length = channels[0]?.length ?? 0;
  return { numberOfChannels: channels.length, length, sampleRate, duration: length / sampleRate, getChannelData: (i: number) => channels[i] };
}

export class FakeAudioContext {
  static instances: FakeAudioContext[] = [];
  currentTime = 0;
  state: 'running' | 'suspended' | 'closed' = 'running';
  sampleRate = 8000;
  destination = new FakeNode('destination');
  oscillators: FakeOscillator[] = [];
  gains: FakeGain[] = [];
  filters: FakeFilter[] = [];
  sources: FakeBufferSource[] = [];
  compressors: FakeCompressor[] = [];
  listeners = new Map<string, Set<() => void>>();
  /** 업데이트 25-A: decodeAudioData 가 돌려줄 소리 (없으면 실패) */
  decodeResult: ReturnType<typeof fakeAudioBuffer> | null = null;
  decodeCalls = 0;

  constructor() {
    FakeAudioContext.instances.push(this);
  }
  createGain() {
    const g = new FakeGain();
    this.gains.push(g);
    return g;
  }
  createOscillator() {
    const o = new FakeOscillator();
    this.oscillators.push(o);
    return o;
  }
  createBiquadFilter() {
    const f = new FakeFilter();
    this.filters.push(f);
    return f;
  }
  createDynamicsCompressor() {
    const c = new FakeCompressor();
    this.compressors.push(c);
    return c;
  }
  createBufferSource() {
    const s = new FakeBufferSource();
    this.sources.push(s);
    return s;
  }
  createBuffer(_channels: number, length: number) {
    const data = new Float32Array(length);
    return { getChannelData: () => data };
  }
  decodeAudioData(_data: ArrayBuffer) {
    this.decodeCalls++;
    return this.decodeResult ? Promise.resolve(this.decodeResult) : Promise.reject(new Error('decode failed'));
  }
  resume() {
    if (this.state !== 'closed') this.state = 'running';
    return Promise.resolve();
  }
  close() {
    this.state = 'closed';
    return Promise.resolve();
  }
  addEventListener(type: string, fn: () => void) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(fn);
  }
  removeEventListener(type: string, fn: () => void) {
    this.listeners.get(type)?.delete(fn);
  }
}

/** 진짜 AudioContext 자리에 넣기 위한 형 변환 */
export const asAudioContext = (c: FakeAudioContext) => c as unknown as AudioContext;
