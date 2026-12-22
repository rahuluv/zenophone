import React, { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

const FRAME_H264_CONFIG = 0x01;
const FRAME_H264_KEY = 0x02;
const FRAME_H264_DELTA = 0x03;
const FRAME_PNG = 0x10;

export type NormalizedInputEvent =
  | { type: 'tap'; nx: number; ny: number }
  | { type: 'swipe'; nx1: number; ny1: number; nx2: number; ny2: number; durationMs?: number }
  | { type: 'key'; key: string }
  | { type: 'text'; text: string };

interface Props {
  phoneId: string;
  streamMode?: 'auto' | 'png';
  aiTapPoint?: [number, number] | null;
  onNormalizedInput?: (ev: NormalizedInputEvent) => void;
  onDimensions?: (w: number, h: number, mode: string) => void;
  maxHeightClass?: string;
}

function extractAvcCodecString(annexB: Uint8Array): string {
  for (let i = 0; i < annexB.length - 6; i++) {
    let start = -1;
    if (annexB[i] === 0 && annexB[i + 1] === 0 && annexB[i + 2] === 0 && annexB[i + 3] === 1) {
      start = i + 4;
    } else if (annexB[i] === 0 && annexB[i + 1] === 0 && annexB[i + 2] === 1) {
      start = i + 3;
    }
    if (start > 0 && (annexB[start] & 0x1f) === 7 && start + 3 < annexB.length) {
      const hex = (b: number) => b.toString(16).padStart(2, '0').toUpperCase();
      return `avc1.${hex(annexB[start + 1])}${hex(annexB[start + 2])}${hex(annexB[start + 3])}`;
    }
  }
  return 'avc1.42E028';
}

export const PhoneCanvas: React.FC<Props> = ({
  phoneId,
  streamMode = 'auto',
  aiTapPoint,
  onNormalizedInput,
  onDimensions,
  maxHeightClass = 'max-h-[74vh]',
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const dimsRef = useRef<{ w: number; h: number }>({ w: 720, h: 1600 });
  const nativeControlRef = useRef<boolean>(false);
  const lastMoveSentRef = useRef<number>(0);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startNx: number;
    startNy: number;
    downAt: number;
  } | null>(null);

  const [status, setStatus] = useState<'connecting' | 'live' | 'error'>('connecting');
  const [dims, setDims] = useState<{ w: number; h: number }>({ w: 720, h: 1600 });
  const [activeMode, setActiveMode] = useState<string>('...');
  const [nativeCtrl, setNativeCtrl] = useState<boolean>(false);
  const [fps, setFps] = useState<number>(0);
  const [ripple, setRipple] = useState<{ x: number; y: number; id: number } | null>(null);

  useEffect(() => {
    let closed = false;
    let decoder: VideoDecoder | null = null;
    let spsConfig: Uint8Array | null = null;
    let timestampUs = 0;
    let configured = false;
    let needsKey = true;
    let preferHw: HardwareAcceleration = 'prefer-hardware';
    let frameCount = 0;
    const fpsTimer = setInterval(() => {
      setFps(frameCount);
      frameCount = 0;
    }, 1000);

    const syncDims = (w: number, h: number) => {
      if (w > 0 && h > 0 && (dimsRef.current.w !== w || dimsRef.current.h !== h)) {
        dimsRef.current = { w, h };
        setDims({ w, h });
      }
    };

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const supportsWebCodecs = typeof window !== 'undefined' && 'VideoDecoder' in window;
    const reqMode = !supportsWebCodecs ? 'png' : streamMode;
    const wsUrl = `${proto}//${window.location.host}/ws/stream/${encodeURIComponent(phoneId)}?mode=${reqMode}`;

    setStatus('connecting');
    const ws = new WebSocket(wsUrl);
    ws.binaryType = 'arraybuffer';
    wsRef.current = ws;

    const drawFrame = (source: CanvasImageSource, w: number, h: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
      if (ctx) {
        ctx.drawImage(source, 0, 0, w, h);
      }
      frameCount++;
    };

    const ensureDecoder = (codec: string) => {
      if (!supportsWebCodecs) return;
      try {
        if (decoder && decoder.state !== 'closed') decoder.close();
      } catch {
        // ignore
      }
      decoder = new VideoDecoder({
        output: (frame) => {
          syncDims(frame.displayWidth, frame.displayHeight);
          drawFrame(frame, frame.displayWidth, frame.displayHeight);
          frame.close();
          setStatus('live');
        },
        error: () => {
          // If GPU hardware decode failed for this H.264 profile, auto-fallback to software WebCodecs
          if (preferHw === 'prefer-hardware') {
            preferHw = 'prefer-software';
          }
          configured = false;
          needsKey = true;
        },
      });
      decoder.configure({
        codec,
        codedWidth: dimsRef.current.w,
        codedHeight: dimsRef.current.h,
        hardwareAcceleration: preferHw,
        optimizeForLatency: true,
      });
      configured = true;
      needsKey = true;
    };

    ws.onopen = () => setStatus('connecting');

    ws.onmessage = async (ev) => {
      if (closed) return;
      if (typeof ev.data === 'string') {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === 'meta') {
            syncDims(msg.width || 720, msg.height || 1600);
            setActiveMode(msg.mode || 'h264');
            nativeControlRef.current = Boolean(msg.nativeControl);
            setNativeCtrl(Boolean(msg.nativeControl));
            onDimensions?.(dimsRef.current.w, dimsRef.current.h, msg.mode || 'h264');
          } else if (msg.type === 'warning' && msg.message) {
            toast.warning(String(msg.message), { duration: 9000 });
          } else if (msg.type === 'error') {
            setStatus('error');
          }
        } catch {
          // ignore
        }
        return;
      }

      const buf = new Uint8Array(ev.data as ArrayBuffer);
      if (buf.length < 2) return;
      const frameType = buf[0];
      const payload = buf.subarray(1);

      if (frameType === FRAME_PNG) {
        try {
          const bmp = await createImageBitmap(new Blob([payload], { type: 'image/png' }));
          syncDims(bmp.width, bmp.height);
          drawFrame(bmp, bmp.width, bmp.height);
          bmp.close();
          setActiveMode('png');
          setStatus('live');
        } catch {
          // ignore
        }
        return;
      }

      if (!supportsWebCodecs) return;

      if (frameType === FRAME_H264_CONFIG) {
        spsConfig = new Uint8Array(payload);
        ensureDecoder(extractAvcCodecString(spsConfig));
        return;
      }

      if (!configured || !decoder || decoder.state !== 'configured') {
        if (spsConfig) ensureDecoder(extractAvcCodecString(spsConfig));
        else return;
      }

      if (frameType === FRAME_H264_KEY) {
        const combined = spsConfig
          ? new Uint8Array(spsConfig.length + payload.length)
          : payload;
        if (spsConfig) {
          combined.set(spsConfig, 0);
          combined.set(payload, spsConfig.length);
        }
        needsKey = false;
        timestampUs += 16667;
        try {
          decoder!.decode(
            new EncodedVideoChunk({
              type: 'key',
              timestamp: timestampUs,
              data: combined,
            }),
          );
        } catch {
          needsKey = true;
        }
      } else if (frameType === FRAME_H264_DELTA && !needsKey) {
        // Only drop on extreme stall (avoid corrupting P-frame reference chain)
        if (decoder!.decodeQueueSize > 20) {
          needsKey = true;
          return;
        }
        timestampUs += 16667;
        try {
          decoder!.decode(
            new EncodedVideoChunk({
              type: 'delta',
              timestamp: timestampUs,
              data: payload,
            }),
          );
        } catch {
          needsKey = true;
        }
      }
    };

    ws.onerror = () => setStatus('error');
    ws.onclose = () => {
      if (!closed) setStatus('error');
    };

    return () => {
      closed = true;
      clearInterval(fpsTimer);
      try {
        ws.close();
      } catch {
        // ignore
      }
      try {
        if (decoder && decoder.state !== 'closed') decoder.close();
      } catch {
        // ignore
      }
    };
  }, [phoneId, streamMode]);

  const sendWs = (payload: Record<string, unknown>) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(payload));
    }
  };

  const toCoords = (e: React.PointerEvent<HTMLCanvasElement> | React.WheelEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)));
    return {
      nx,
      ny,
      x: Math.round(nx * dimsRef.current.w),
      y: Math.round(ny * dimsRef.current.h),
      pctX: nx * 100,
      pctY: ny * 100,
    };
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.focus();
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = toCoords(e);
    dragRef.current = {
      pointerId: e.pointerId,
      startX: pt.x,
      startY: pt.y,
      startNx: pt.nx,
      startNy: pt.ny,
      downAt: Date.now(),
    };
    setRipple({ x: pt.pctX, y: pt.pctY, id: Date.now() });
    setTimeout(() => setRipple((r) => (r && Date.now() - r.id > 260 ? null : r)), 300);

    if (nativeControlRef.current) {
      // Instant <5ms native ACTION_DOWN
      sendWs({ type: 'touch', action: 0, x: pt.x, y: pt.y });
    }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragRef.current || !nativeControlRef.current) return;
    const now = performance.now();
    if (now - lastMoveSentRef.current < 14) return; // smooth ~60-70Hz streaming drag
    lastMoveSentRef.current = now;
    const pt = toCoords(e);
    sendWs({ type: 'touch', action: 2, x: pt.x, y: pt.y });
  };

  const finishPointer = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const start = dragRef.current;
    dragRef.current = null;
    if (!start) return;
    try {
      e.currentTarget.releasePointerCapture(start.pointerId);
    } catch {
      // ignore
    }
    const end = toCoords(e);
    const dist = Math.hypot(end.x - start.startX, end.y - start.startY);
    const elapsed = Date.now() - start.downAt;

    if (nativeControlRef.current) {
      // Instant <5ms native ACTION_UP
      sendWs({ type: 'touch', action: 1, x: end.x, y: end.y });
    } else if (dist > 18) {
      sendWs({
        type: 'swipe',
        x1: start.startX,
        y1: start.startY,
        x2: end.x,
        y2: end.y,
        durationMs: Math.min(800, Math.max(120, elapsed)),
      });
    } else if (elapsed > 550) {
      sendWs({ type: 'long_press', x: end.x, y: end.y, durationMs: Math.min(1800, elapsed) });
    } else {
      sendWs({ type: 'tap', x: end.x, y: end.y });
    }

    // Mirror normalized gesture for Group Sync followers
    if (onNormalizedInput) {
      if (dist > 18) {
        onNormalizedInput({
          type: 'swipe',
          nx1: start.startNx,
          ny1: start.startNy,
          nx2: end.nx,
          ny2: end.ny,
          durationMs: Math.min(800, Math.max(120, elapsed)),
        });
      } else {
        onNormalizedInput({ type: 'tap', nx: end.nx, ny: end.ny });
      }
    }
  };

  const onWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    if (!nativeControlRef.current) return;
    e.preventDefault();
    const pt = toCoords(e);
    const vScroll = e.deltaY > 0 ? -2.5 : 2.5;
    const hScroll = Math.abs(e.deltaX) > 2 ? (e.deltaX > 0 ? -2 : 2) : 0;
    sendWs({ type: 'scroll', x: pt.x, y: pt.y, hScroll, vScroll });
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLCanvasElement>) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      sendWs({ type: 'key', key: 'ENTER' });
      onNormalizedInput?.({ type: 'key', key: 'ENTER' });
    } else if (e.key === 'Backspace') {
      e.preventDefault();
      sendWs({ type: 'key', key: 'DEL' });
      onNormalizedInput?.({ type: 'key', key: 'DEL' });
    } else if (e.key === 'Escape') {
      e.preventDefault();
      sendWs({ type: 'key', key: 'BACK' });
      onNormalizedInput?.({ type: 'key', key: 'BACK' });
    } else if (e.key.length === 1) {
      e.preventDefault();
      sendWs({ type: 'text', text: e.key });
      onNormalizedInput?.({ type: 'text', text: e.key });
    }
  };

  const aiPct =
    aiTapPoint && dimsRef.current.w > 0 && dimsRef.current.h > 0
      ? {
          x: (aiTapPoint[0] / dimsRef.current.w) * 100,
          y: (aiTapPoint[1] / dimsRef.current.h) * 100,
        }
      : null;

  return (
    <div className="relative inline-flex flex-col items-center">
      {/* Crisp matte monochrome hardware bezel */}
      <div className="relative rounded-[24px] border border-zinc-800 bg-[#050507] p-[7px] shadow-[0_20px_60px_rgba(0,0,0,0.85)]">
        <div className="relative overflow-hidden rounded-[18px] bg-black">
          <canvas
            ref={canvasRef}
            tabIndex={0}
            width={360}
            height={800}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={finishPointer}
            onPointerCancel={finishPointer}
            onWheel={onWheel}
            onKeyDown={onKeyDown}
            className={`block w-auto cursor-pointer select-none touch-none outline-none ${maxHeightClass}`}
            style={{ aspectRatio: `${dims.w} / ${dims.h}` }}
          />

          {/* Subtle touch ripple */}
          {ripple && (
            <span
              key={ripple.id}
              className="pointer-events-none absolute -ml-3 -mt-3 h-6 w-6 animate-ping rounded-full bg-white/30 ring-1 ring-white/60"
              style={{ left: `${ripple.x}%`, top: `${ripple.y}%` }}
            />
          )}

          {/* AI Copilot target highlight */}
          {aiPct && (
            <div
              className="pointer-events-none absolute -ml-4 -mt-4 flex h-8 w-8 items-center justify-center rounded-full border-2 border-amber-400 bg-amber-400/20"
              style={{ left: `${aiPct.x}%`, top: `${aiPct.y}%` }}
            >
              <span className="h-1.5 w-1.5 rounded-full bg-amber-300" />
            </div>
          )}

          {/* Connecting / status overlay */}
          {status !== 'live' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/85 px-4 text-center">
              <div className="mb-3 h-5 w-5 animate-spin rounded-full border-2 border-zinc-300 border-t-transparent" />
              <div className="text-xs font-medium text-zinc-200">
                {status === 'connecting' ? 'Connecting 60fps stream...' : 'Display offline'}
              </div>
              <div className="mt-1 font-mono text-[10px] text-zinc-500">{phoneId}</div>
            </div>
          )}

          {/* Live stream + FPS + control transport telemetry badge */}
          <div className="pointer-events-none absolute right-2 top-2 flex items-center gap-1.5 rounded bg-black/75 px-1.5 py-0.5 font-mono text-[9.5px] uppercase tracking-wider text-zinc-300">
            <span className={`h-1.5 w-1.5 rounded-full ${nativeCtrl ? 'bg-emerald-400' : 'bg-amber-400'}`} />
            <span>
              {activeMode === 'h264' ? `H.264 ${fps > 0 ? `${fps}fps` : ''}` : activeMode === 'png' ? 'PNG' : '...'}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
