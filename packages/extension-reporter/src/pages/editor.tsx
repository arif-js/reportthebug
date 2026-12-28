/**
 * Screenshot editor: arrows, boxes, inline text, blur and crop, drawn over the screenshot.
 * Blur pixelates the area for real, so hidden text cannot be read back from the image.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '@reportthebug/ui-kit';

export type Tool = 'arrow' | 'box' | 'text' | 'blur' | 'crop';

export const EDITOR_COLORS = ['#ef4444', '#f59e0b', '#2563eb', '#16a34a'] as const;
const COLOR_LABELS: Record<string, string> = {
  '#ef4444': 'Red',
  '#f59e0b': 'Amber',
  '#2563eb': 'Blue',
  '#16a34a': 'Green',
};

export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type Shape =
  | { tool: 'arrow' | 'box' | 'blur'; x1: number; y1: number; x2: number; y2: number; color?: string }
  | { tool: 'text'; x1: number; y1: number; text: string; color?: string };

type HistoryEntry =
  | { kind: 'shape'; shape: Shape }
  | { kind: 'crop'; prevCrop?: CropRect; nextCrop: CropRect };

const DEFAULT_COLOR = EDITOR_COLORS[0];

/** Normalizes and clamps a crop rectangle to image pixel bounds. */
export function clampCrop(rect: CropRect, maxWidth: number, maxHeight: number): CropRect {
  const safeMaxW = Math.max(1, Math.floor(maxWidth));
  const safeMaxH = Math.max(1, Math.floor(maxHeight));
  const x0 = Math.min(rect.x, rect.x + rect.width);
  const y0 = Math.min(rect.y, rect.y + rect.height);
  const x1 = Math.max(rect.x, rect.x + rect.width);
  const y1 = Math.max(rect.y, rect.y + rect.height);
  const x = Math.min(safeMaxW - 1, Math.max(0, Math.round(x0)));
  const y = Math.min(safeMaxH - 1, Math.max(0, Math.round(y0)));
  const width = Math.min(safeMaxW - x, Math.max(1, Math.round(x1 - x)));
  const height = Math.min(safeMaxH - y, Math.max(1, Math.round(y1 - y)));
  return { x, y, width, height };
}

function drawArrow(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number, scale: number): void {
  const head = 18 * scale;
  const angle = Math.atan2(y2 - y1, x2 - x1);
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - head * Math.cos(angle - Math.PI / 7), y2 - head * Math.sin(angle - Math.PI / 7));
  ctx.lineTo(x2 - head * Math.cos(angle + Math.PI / 7), y2 - head * Math.sin(angle + Math.PI / 7));
  ctx.closePath();
  ctx.fill();
}

/** Pixelates a region in place by averaging blocks of pixels. */
export function pixelate(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, block: number): void {
  const left = Math.max(0, Math.floor(Math.min(x, x + w)));
  const top = Math.max(0, Math.floor(Math.min(y, y + h)));
  const width = Math.min(ctx.canvas.width - left, Math.ceil(Math.abs(w)));
  const height = Math.min(ctx.canvas.height - top, Math.ceil(Math.abs(h)));
  if (width <= 0 || height <= 0) return;
  const img = ctx.getImageData(left, top, width, height);
  const d = img.data;
  for (let by = 0; by < height; by += block) {
    for (let bx = 0; bx < width; bx += block) {
      let r = 0, g = 0, b = 0, n = 0;
      for (let yy = by; yy < Math.min(by + block, height); yy++) {
        for (let xx = bx; xx < Math.min(bx + block, width); xx++) {
          const i = (yy * width + xx) * 4;
          r += d[i]!; g += d[i + 1]!; b += d[i + 2]!; n++;
        }
      }
      r /= n; g /= n; b /= n;
      for (let yy = by; yy < Math.min(by + block, height); yy++) {
        for (let xx = bx; xx < Math.min(bx + block, width); xx++) {
          const i = (yy * width + xx) * 4;
          d[i] = r; d[i + 1] = g; d[i + 2] = b;
        }
      }
    }
  }
  ctx.putImageData(img, left, top);
}

export function renderShapes(ctx: CanvasRenderingContext2D, image: HTMLImageElement, shapes: Shape[]): void {
  ctx.drawImage(image, 0, 0);
  const scale = Math.max(1, ctx.canvas.width / 1280);
  ctx.lineWidth = 4 * scale;
  ctx.font = `${Math.round(22 * scale)}px system-ui, sans-serif`;
  for (const s of shapes) {
    if (s.tool === 'blur') pixelate(ctx, s.x1, s.y1, s.x2 - s.x1, s.y2 - s.y1, Math.round(12 * scale));
  }
  for (const s of shapes) {
    const color = s.color ?? DEFAULT_COLOR;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    if (s.tool === 'box') ctx.strokeRect(s.x1, s.y1, s.x2 - s.x1, s.y2 - s.y1);
    else if (s.tool === 'arrow') drawArrow(ctx, s.x1, s.y1, s.x2, s.y2, scale);
    else if (s.tool === 'text') {
      const pad = 6 * scale;
      const width = ctx.measureText(s.text).width;
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ctx.fillRect(s.x1 - pad, s.y1 - 24 * scale, width + pad * 2, 32 * scale);
      ctx.fillStyle = color;
      ctx.fillText(s.text, s.x1, s.y1);
    }
  }
}

export function ScreenshotEditor(props: { src: string; onChange: (dataUrl: string, annotated: boolean) => void }): ReactNode {
  const canvas = useRef<HTMLCanvasElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [image, setImage] = useState<HTMLImageElement>();
  const [tool, setTool] = useState<Tool>('arrow');
  const [color, setColor] = useState<string>(DEFAULT_COLOR);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [draft, setDraft] = useState<Shape>();
  const [draftCrop, setDraftCrop] = useState<CropRect>();
  const [textInput, setTextInput] = useState<{ imageX: number; imageY: number; leftPct: number; topPct: number; value: string }>();

  const shapes: Shape[] = history.flatMap((entry) => (entry.kind === 'shape' ? [entry.shape] : []));
  const crop: CropRect | undefined = (() => {
    for (let i = history.length - 1; i >= 0; i--) {
      const entry = history[i]!;
      if (entry.kind === 'crop') return entry.nextCrop;
    }
    return undefined;
  })();

  useEffect(() => {
    const img = new Image();
    img.onload = () => setImage(img);
    img.src = props.src;
  }, [props.src]);

  useEffect(() => {
    if (textInput) inputRef.current?.focus();
  }, [textInput]);

  useEffect(() => {
    const c = canvas.current;
    if (!c || !image) return;
    const scratch = document.createElement('canvas');
    scratch.width = image.naturalWidth;
    scratch.height = image.naturalHeight;
    const sctx = scratch.getContext('2d', { willReadFrequently: true })!;
    renderShapes(sctx, image, draft ? [...shapes, draft] : shapes);

    const view = crop ?? { x: 0, y: 0, width: image.naturalWidth, height: image.naturalHeight };
    c.width = view.width;
    c.height = view.height;
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(scratch, view.x, view.y, view.width, view.height, 0, 0, view.width, view.height);

    if (draftCrop) {
      const normalized = clampCrop(draftCrop, image.naturalWidth, image.naturalHeight);
      const rx = normalized.x - view.x;
      const ry = normalized.y - view.y;
      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      ctx.fillRect(0, 0, view.width, Math.max(0, ry));
      ctx.fillRect(0, ry + normalized.height, view.width, Math.max(0, view.height - (ry + normalized.height)));
      ctx.fillRect(0, ry, Math.max(0, rx), normalized.height);
      ctx.fillRect(rx + normalized.width, ry, Math.max(0, view.width - (rx + normalized.width)), normalized.height);
      ctx.save();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(2, view.width / 400);
      ctx.setLineDash([8, 6]);
      ctx.strokeRect(rx, ry, normalized.width, normalized.height);
      ctx.restore();
    }
  }, [image, history, draft, draftCrop]);

  useEffect(() => {
    if (!image || !canvas.current || draft || draftCrop) return;
    const hasEdits = history.length > 0;
    props.onChange(hasEdits ? canvas.current.toDataURL('image/png') : props.src, hasEdits);
  }, [history, image, draft, draftCrop]);

  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const viewX = crop?.x ?? 0;
    const viewY = crop?.y ?? 0;
    const sx = e.currentTarget.width / rect.width;
    const sy = e.currentTarget.height / rect.height;
    return {
      x: viewX + (e.clientX - rect.left) * sx,
      y: viewY + (e.clientY - rect.top) * sy,
      leftPct: Math.min(90, Math.max(2, ((e.clientX - rect.left) / rect.width) * 100)),
      topPct: Math.min(90, Math.max(2, ((e.clientY - rect.top) / rect.height) * 100)),
    };
  };

  const commitText = () => {
    if (!textInput) return;
    const trimmed = textInput.value.trim();
    if (trimmed) {
      setHistory((prev) => [...prev, { kind: 'shape', shape: { tool: 'text', x1: textInput.imageX, y1: textInput.imageY, text: trimmed, color } }]);
    }
    setTextInput(undefined);
  };

  const showColors = tool === 'arrow' || tool === 'box' || tool === 'text';

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-1" role="toolbar" aria-label="Drawing tools">
        {(['arrow', 'box', 'text', 'blur', 'crop'] as Tool[]).map((t) => (
          <Button key={t} size="sm" variant={tool === t ? 'solid' : 'outline'} onClick={() => { setTool(t); setTextInput(undefined); }} aria-pressed={tool === t}>
            {{ arrow: 'Arrow', box: 'Box', text: 'Text', blur: 'Blur', crop: 'Crop' }[t]}
          </Button>
        ))}
        {showColors ? (
          <div className="mx-1 flex items-center gap-1" role="radiogroup" aria-label="Annotation color">
            {EDITOR_COLORS.map((swatch) => (
              <button
                key={swatch}
                type="button"
                role="radio"
                aria-checked={color === swatch}
                aria-label={COLOR_LABELS[swatch] ?? swatch}
                onClick={() => setColor(swatch)}
                className={`h-5 w-5 rounded-full border-2 ${color === swatch ? 'border-slate-900 dark:border-white scale-110' : 'border-transparent'}`}
                style={{ backgroundColor: swatch }}
              />
            ))}
          </div>
        ) : null}
        <Button size="sm" variant="ghost" disabled={!history.length} onClick={() => { setTextInput(undefined); setHistory((prev) => prev.slice(0, -1)); }}>
          Undo
        </Button>
        <Button size="sm" variant="ghost" disabled={!history.length} onClick={() => { setTextInput(undefined); setHistory([]); }}>
          Clear
        </Button>
      </div>
      <div className="relative">
        <canvas
          ref={canvas}
          data-testid="screenshot-canvas"
          className="w-full cursor-crosshair rounded-lg border border-slate-200 dark:border-slate-800"
          onPointerDown={(e) => {
            if (!image) return;
            const p = point(e);
            if (tool === 'text') {
              setTextInput({ imageX: p.x, imageY: p.y, leftPct: p.leftPct, topPct: p.topPct, value: '' });
              return;
            }
            e.currentTarget.setPointerCapture(e.pointerId);
            if (tool === 'crop') {
              setDraftCrop({ x: p.x, y: p.y, width: 0, height: 0 });
              return;
            }
            setDraft({ tool, x1: p.x, y1: p.y, x2: p.x, y2: p.y, ...(tool === 'blur' ? {} : { color }) });
          }}
          onPointerMove={(e) => {
            if (tool === 'crop' && draftCrop) {
              const p = point(e);
              setDraftCrop({ ...draftCrop, width: p.x - draftCrop.x, height: p.y - draftCrop.y });
              return;
            }
            if (!draft || draft.tool === 'text') return;
            const p = point(e);
            setDraft({ ...draft, x2: p.x, y2: p.y });
          }}
          onPointerUp={() => {
            if (draftCrop && image) {
              if (Math.abs(draftCrop.width) > 16 && Math.abs(draftCrop.height) > 16) {
                const nextCrop = clampCrop(draftCrop, image.naturalWidth, image.naturalHeight);
                setHistory((prev) => [...prev, { kind: 'crop', ...(crop ? { prevCrop: crop } : {}), nextCrop }]);
              }
              setDraftCrop(undefined);
              return;
            }
            if (draft && draft.tool !== 'text' && (Math.abs(draft.x2 - draft.x1) > 4 || Math.abs(draft.y2 - draft.y1) > 4)) {
              setHistory((prev) => [...prev, { kind: 'shape', shape: draft }]);
            }
            setDraft(undefined);
          }}
        />
        {textInput ? (
          <input
            ref={inputRef}
            type="text"
            data-testid="screenshot-text-input"
            aria-label="Annotation text"
            value={textInput.value}
            placeholder="Type note, press Enter"
            style={{ left: `${textInput.leftPct}%`, top: `${textInput.topPct}%`, color }}
            className="absolute z-10 min-w-[140px] rounded border border-slate-400 bg-white/95 px-2 py-1 text-sm shadow dark:border-slate-600 dark:bg-slate-900/95"
            onChange={(e) => setTextInput({ ...textInput, value: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                commitText();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                setTextInput(undefined);
              }
            }}
            onBlur={commitText}
          />
        ) : null}
      </div>
    </div>
  );
}
