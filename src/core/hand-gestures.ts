export type GestureCommand = 'scatter' | 'tree' | 'fireworks';

interface HandLandmark {
  x: number;
  y: number;
  z: number;
}

interface HandResult {
  landmarks: HandLandmark[][];
}

interface HandLandmarker {
  detectForVideo(video: HTMLVideoElement, timestamp: number): HandResult;
  close(): void;
}

interface HandCallbacks {
  onCommand(command: GestureCommand): void;
  onAim(x: number, y: number, pinching: boolean): void;
  onLabel(label: string): void;
}

const VISION_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs';
const WASM_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm';
const MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';
const CONNECTIONS: Array<[number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

function distance(first: HandLandmark, second: HandLandmark): number {
  return Math.hypot(first.x - second.x, first.y - second.y, first.z - second.z);
}

function extended(landmarks: HandLandmark[], tip: number, base: number, wrist: number): boolean {
  const tipPoint = landmarks[tip];
  const basePoint = landmarks[base];
  const wristPoint = landmarks[wrist];
  if (!tipPoint || !basePoint || !wristPoint) return false;
  return distance(wristPoint, tipPoint) > distance(wristPoint, basePoint) * 1.12;
}

export class HandGestureController {
  private readonly video: HTMLVideoElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly callbacks: HandCallbacks;
  private landmarker: HandLandmarker | null = null;
  private stream: MediaStream | null = null;
  private animationFrame = 0;
  private lastVideoTime = -1;
  private lastCommandAt = 0;
  private active = false;

  constructor(video: HTMLVideoElement, canvas: HTMLCanvasElement, callbacks: HandCallbacks) {
    this.video = video;
    this.canvas = canvas;
    this.callbacks = callbacks;
  }

  async start(): Promise<void> {
    if (this.active) return;
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('当前浏览器不支持摄像头');

    this.stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
      audio: false,
    });
    this.video.srcObject = this.stream;
    await this.video.play();

    const vision = (await import(/* @vite-ignore */ VISION_URL)) as {
      FilesetResolver: { forVisionTasks(path: string): Promise<unknown> };
      HandLandmarker: {
        createFromOptions(fileset: unknown, options: Record<string, unknown>): Promise<HandLandmarker>;
      };
    };
    const fileset = await vision.FilesetResolver.forVisionTasks(WASM_URL);
    try {
      this.landmarker = await vision.HandLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: MODEL_URL, delegate: 'GPU' },
        runningMode: 'VIDEO',
        numHands: 1,
        minHandDetectionConfidence: 0.55,
        minHandPresenceConfidence: 0.55,
        minTrackingConfidence: 0.5,
      });
    } catch {
      this.landmarker = await vision.HandLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: MODEL_URL, delegate: 'CPU' },
        runningMode: 'VIDEO',
        numHands: 1,
      });
    }

    this.active = true;
    this.callbacks.onLabel('把手掌放进画面');
    this.tick();
  }

  stop(): void {
    this.active = false;
    cancelAnimationFrame(this.animationFrame);
    this.landmarker?.close();
    this.landmarker = null;
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    this.video.srcObject = null;
    const context = this.canvas.getContext('2d');
    context?.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  private readonly tick = (): void => {
    if (!this.active || !this.landmarker) return;
    if (this.video.readyState >= 2 && this.video.currentTime !== this.lastVideoTime) {
      this.lastVideoTime = this.video.currentTime;
      try {
        const result = this.landmarker.detectForVideo(this.video, performance.now());
        this.processResult(result);
      } catch {
        this.callbacks.onLabel('手势模型仍在准备中');
      }
    }
    this.animationFrame = requestAnimationFrame(this.tick);
  };

  private processResult(result: HandResult): void {
    this.draw(result.landmarks[0]);
    const landmarks = result.landmarks[0];
    if (!landmarks || landmarks.length < 21) {
      this.callbacks.onLabel('把手掌放进画面');
      return;
    }

    const wrist = landmarks[0];
    const pinkyBase = landmarks[17];
    if (!wrist || !pinkyBase) return;
    const palm = Math.max(0.01, distance(wrist, pinkyBase));
    const fingers = [
      extended(landmarks, 4, 3, 0),
      extended(landmarks, 8, 6, 0),
      extended(landmarks, 12, 10, 0),
      extended(landmarks, 16, 14, 0),
      extended(landmarks, 20, 18, 0),
    ];
    const count = fingers.filter(Boolean).length;
    const indexTip = landmarks[8];
    const thumbTip = landmarks[4];
    if (indexTip && thumbTip) {
      const pinching = distance(indexTip, thumbTip) < palm * 0.36;
      this.callbacks.onAim(1 - indexTip.x, indexTip.y, pinching);
    }

    const now = performance.now();
    const canTrigger = now - this.lastCommandAt > 900;
    if (count >= 4) {
      this.callbacks.onLabel('张掌 · 星云散开');
      if (canTrigger) this.emit('scatter', now);
    } else if (count === 0) {
      this.callbacks.onLabel('握拳 · 聚合成树');
      if (canTrigger) this.emit('tree', now);
    } else if (count === 3 && fingers[1] && fingers[2] && fingers[3]) {
      this.callbacks.onLabel('三指 · 烟花升空');
      if (now - this.lastCommandAt > 1600) this.emit('fireworks', now);
    } else if (count === 1 && fingers[1]) {
      this.callbacks.onLabel('食指 · 移动星光');
    } else {
      this.callbacks.onLabel('手势已识别 · 张掌、握拳或三指');
    }
  }

  private emit(command: GestureCommand, now: number): void {
    this.lastCommandAt = now;
    this.callbacks.onCommand(command);
  }

  private draw(landmarks: HandLandmark[] | undefined): void {
    const context = this.canvas.getContext('2d');
    if (!context) return;
    const { width, height } = this.canvas;
    context.clearRect(0, 0, width, height);
    context.fillStyle = 'rgba(5, 5, 15, 0.92)';
    context.fillRect(0, 0, width, height);
    if (!landmarks) return;

    context.lineWidth = 2;
    context.strokeStyle = 'rgba(255, 222, 138, 0.76)';
    context.beginPath();
    for (const [from, to] of CONNECTIONS) {
      const first = landmarks[from];
      const second = landmarks[to];
      if (!first || !second) continue;
      context.moveTo((1 - first.x) * width, first.y * height);
      context.lineTo((1 - second.x) * width, second.y * height);
    }
    context.stroke();

    for (const [index, point] of landmarks.entries()) {
      context.fillStyle = index === 4 || index === 8 ? '#ff9bd2' : '#fff7d8';
      context.beginPath();
      context.arc((1 - point.x) * width, point.y * height, index === 4 || index === 8 ? 4 : 2.6, 0, Math.PI * 2);
      context.fill();
    }
  }
}
