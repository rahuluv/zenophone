import React, { useEffect, useRef, useState } from 'react';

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
  // Scan for SPS NAL unit (type 7) after 00 00 00 01 or 00 00 01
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
  const dragRef = useRef<{
    startX: number;
    startY: number;
    startNx: number;
    startNy: number;
    downAt: number;
  } | null>(null);

  const [status, setStatus] = useState<'connecting' | 'live' | 'error'>('connecting');
  const [activeMode, setActiveMode] = useState<string>('...');
  const [ripple, setRipple] = useState<{ x: number; y: number; id: number } | null>(null);

  useEffect(() => {
    let closed = false;
    let decoder: VideoDecoder | null = null;
    let spsConfig: Uint8Array | null = null;
    let timestampUs = 0;
    let configured = false;
    let needsKey = true;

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
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(source, 0, 0, w, h);
      }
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
          dimsRef.current = { w: frame.displayWidth, h: frame.displayHeight };
          drawFrame(frame, frame.displayWidth, frame.displayHeight);
          frame.close();
          setStatus('live');
        },
        error: () => {
          configured = false;
          needsKey = true;
        },
      });
      decoder.configure({
        codec,
        codedWidth: dimsRef.current.w,
        codedHeight: dimsRef.current.h,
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
            dimsRef.current = { w: msg.width || 720, h: msg.height || 1600 };
            setActiveMode(msg.mode || 'h264');
            onDimensions?.(dimsRef.current.w, dimsRef.current.h, msg.mode || 'h264');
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
          dimsRef.current = { w: bmp.width, h: bmp.height };
          drawFrame(bmp, bmp.width, bmp.height);
          bmp.close();
          setActiveMode('png');
          setStatus('live');
        } catch {
          // ignore bad frame
        }
        return;
      }

      if (!supportsWebCodecs) return;

      if (frameType === FRAME_H264_CONFIG) {
        spsConfig = new Uint8Array(payload);
        const codec = extractAvcCodecString(spsConfig);
        ensureDecoder(codec);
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
        timestampUs += 33333;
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
        timestampUs += 33333;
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

  const toCoords = (e: React.PointerEvent<HTMLCanvasElement>) => {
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
    e.currentTarget.focus();
    const pt = toCoords(e);
    dragRef.current = {
      startX: pt.x,
      startY: pt.y,
      startNx: pt.nx,
      startNy: pt.ny,
      downAt: Date.now(),
    };
  };

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const start = dragRef.current;
    dragRef.current = null;
    if (!start) return;
    const end = toCoords(e);
    const dist = Math.hypot(end.x - start.startX, end.y - start.startY);
    const elapsed = Date.now() - start.downAt;

    setRipple({ x: end.pctX, y: end.pctY, id: Date.now() });
    setTimeout(() => setRipple((r) => (r && Date.now() - r.id > 380 ? null : r)), 420);

    if (dist > 18) {
      const dur = Math.min(800, Math.max(120, elapsed));
      sendWs({ type: 'swipe', x1: start.startX, y1: start.startY, x2: end.x, y2: end.y, durationMs: dur });
      onNormalizedInput?.({
        type: 'swipe',
        nx1: start.startNx,
        ny1: start.startNy,
        nx2: end.nx,
        ny2: end.ny,
        durationMs: dur,
      });
    } else if (elapsed > 550) {
      sendWs({ type: 'long_press', x: end.x, y: end.y, durationMs: Math.min(1800, elapsed) });
      onNormalizedInput?.({ type: 'tap', nx: end.nx, ny: end.ny });
    } else {
      sendWs({ type: 'tap', x: end.x, y: end.y });
      onNormalizedInput?.({ type: 'tap', nx: end.nx, ny: end.ny });
    }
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
      {/* Sleek hardware phone frame */}
      <div className="relative rounded-[28px] border-2 border-slate-700/80 bg-black p-2 shadow-[0_24px_80px_rgba(0,0,0,0.65)] ring-1 ring-white/5">
        <div className="relative overflow-hidden rounded-[20px] bg-slate-950">
          <canvas
            ref={canvasRef}
            tabIndex={0}
            width={360}
            height={800}
            onPointerDown={onPointerDown}
            onPointerUp={onPointerUp}
            onKeyDown={onKeyDown}
            className={`block w-auto cursor-pointer select-none outline-none ${maxHeightClass}`}
            style={{ aspectRatio: `${dimsRef.current.w} / ${dimsRef.current.h}` }}
          />

          {/* Touch ripple overlay */}
          {ripple && (
            <span
              key={ripple.id}
              className="pointer-events-none absolute -ml-4 -mt-4 h-8 w-8 animate-ping rounded-full bg-emerald-400/50 ring-2 ring-emerald-300"
              style={{ left: `${ripple.x}%`, top: `${ripple.y}%` }}
            />
          )}

          {/* AI Copilot target highlight */}
          {aiPct && (
            <div
              className="pointer-events-none absolute -ml-5 -mt-5 flex h-10 w-10 items-center justify-center rounded-full border-2 border-violet-400 bg-violet-500/25 shadow-[0_0_20px_rgba(167,139,250,0.75)]"
              style={{ left: `${aiPct.x}%`, top: `${aiPct.y}%` }}
            >
              <span className="h-2 w-2 rounded-full bg-violet-300" />
            </div>
          )}

          {/* Connecting / status overlay */}
          {status !== 'live' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/80 px-4 text-center backdrop-blur-sm">
              <div className="mb-3 h-7 w-7 animate-spin rounded-full border-2 border-indigo-400 border-t-transparent" />
              <div className="text-xs font-medium text-slate-200">
                {status === 'connecting' ? 'Connecting live Android display...' : 'Stream reconnecting or device offline'}
              </div>
              <div className="mt-1 font-mono text-[10px] text-slate-400">{phoneId}</div>
            </div>
          )}

          {/* Subtle stream mode badge */}
          <div className="pointer-events-none absolute right-2 top-2 rounded-full bg-black/65 px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-emerald-300 backdrop-blur">
            {activeMode === 'h264' ? 'H.264 WebCodecs' : activeMode === 'png' ? 'Live Frame' : 'Sync'}
          </div>
        </div>
      </div>
    </div>
  );
};

