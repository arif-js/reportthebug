/**
 * Screenshot editor: arrows, boxes, text and blur, drawn on a canvas over the screenshot.
 * Blur pixelates the area for real, so hidden text cannot be read back from the image.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '@reportthebug/ui-kit';

export type Tool = 'arrow' | 'box' | 'text' | 'blur';

export type Shape =
  | { tool: 'arrow' | 'box' | 'blur'; x1: number; y1: number; x2: number; y2: number }
  | { tool: 'text'; x1: number; y1: number; text: string };

const COLOR = '#ef4444';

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
  ctx.strokeStyle = COLOR;
  ctx.fillStyle = COLOR;
  ctx.font = `${Math.round(22 * scale)}px system-ui, sans-serif`;
  for (const s of shapes) {
    if (s.tool === 'blur') pixelate(ctx, s.x1, s.y1, s.x2 - s.x1, s.y2 - s.y1, Math.round(12 * scale));
  }
  for (const s of shapes) {
    if (s.tool === 'box') ctx.strokeRect(s.x1, s.y1, s.x2 - s.x1, s.y2 - s.y1);
    else if (s.tool === 'arrow') drawArrow(ctx, s.x1, s.y1, s.x2, s.y2, scale);
    else if (s.tool === 'text') {
      const pad = 6 * scale;
      const width = ctx.measureText(s.text).width;
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ctx.fillRect(s.x1 - pad, s.y1 - 24 * scale, width + pad * 2, 32 * scale);
      ctx.fillStyle = COLOR;
      ctx.fillText(s.text, s.x1, s.y1);
    }
  }
}

export function ScreenshotEditor(props: { src: string; onChange: (dataUrl: string, annotated: boolean) => void }): ReactNode {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [image, setImage] = useState<HTMLImageElement>();
  const [tool, setTool] = useState<Tool>('arrow');
  const [shapes, setShapes] = useState<Shape[]>([]);
  const [draft, setDraft] = useState<Shape>();

  useEffect(() => {
    const img = new Image();
    img.onload = () => setImage(img);
    img.src = props.src;
  }, [props.src]);

  useEffect(() => {
    const c = canvas.current;
    if (!c || !image) return;
    c.width = image.naturalWidth;
    c.height = image.naturalHeight;
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    renderShapes(ctx, image, draft ? [...shapes, draft] : shapes);
  }, [image, shapes, draft]);

  useEffect(() => {
    if (!image || !canvas.current || draft) return;
    props.onChange(shapes.length ? canvas.current.toDataURL('image/png') : props.src, shapes.length > 0);
  }, [shapes, image]);

  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.currentTarget.width / rect.width;
    const sy = e.currentTarget.height / rect.height;
    return { x: (e.clientX - rect.left) * sx, y: (e.clientY - rect.top) * sy };
  };

  return (
    <div>
      <div className="mb-2 flex flex-wrap gap-1" role="toolbar" aria-label="Drawing tools">
        {(['arrow', 'box', 'text', 'blur'] as Tool[]).map((t) => (
          <Button key={t} size="sm" variant={tool === t ? 'solid' : 'outline'} onClick={() => setTool(t)} aria-pressed={tool === t}>
            {{ arrow: 'Arrow', box: 'Box', text: 'Text', blur: 'Blur' }[t]}
          </Button>
        ))}
        <Button size="sm" variant="ghost" disabled={!shapes.length} onClick={() => setShapes(shapes.slice(0, -1))}>
          Undo
        </Button>
        <Button size="sm" variant="ghost" disabled={!shapes.length} onClick={() => setShapes([])}>
          Clear
        </Button>
      </div>
      <canvas
        ref={canvas}
        data-testid="screenshot-canvas"
        className="w-full cursor-crosshair rounded-lg border border-slate-200 dark:border-slate-800"
        onPointerDown={(e) => {
          const p = point(e);
          if (tool === 'text') {
            const text = window.prompt('Text to add');
            if (text) setShapes([...shapes, { tool: 'text', x1: p.x, y1: p.y, text }]);
            return;
          }
          e.currentTarget.setPointerCapture(e.pointerId);
          setDraft({ tool, x1: p.x, y1: p.y, x2: p.x, y2: p.y });
        }}
        onPointerMove={(e) => {
          if (!draft || draft.tool === 'text') return;
          const p = point(e);
          setDraft({ ...draft, x2: p.x, y2: p.y });
        }}
        onPointerUp={() => {
          if (draft && draft.tool !== 'text' && (Math.abs(draft.x2 - draft.x1) > 4 || Math.abs(draft.y2 - draft.y1) > 4)) setShapes([...shapes, draft]);
          setDraft(undefined);
        }}
      />
    </div>
  );
}
