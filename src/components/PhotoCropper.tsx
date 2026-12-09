import { useEffect, useRef, useState } from 'react';
import { Modal } from './ui';
import { loadImage, squareDataUrl, squareLayout } from '../lib/image';

const FRAME = 320;

/** Lets a member zoom and move a picture until the square crop looks right. */
export function PhotoCropper({
  src,
  onClose,
  onDone,
}: {
  src: string | null;
  onClose: () => void;
  onDone: (dataUrl: string) => Promise<void> | void;
}) {
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);

  useEffect(() => {
    setImage(null);
    setZoom(1);
    setOffset({ x: 0, y: 0 });
    setError(null);
    setBusy(false);
    if (!src) return;
    let alive = true;
    loadImage(src)
      .then((picture) => {
        if (alive) setImage(picture);
      })
      .catch((err: unknown) => {
        if (alive) setError(err instanceof Error ? err.message : 'That picture did not load.');
      });
    return () => {
      alive = false;
    };
  }, [src]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !image) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#efeee8';
    ctx.fillRect(0, 0, FRAME, FRAME);
    const box = squareLayout(
      image.naturalWidth || image.width,
      image.naturalHeight || image.height,
      FRAME,
      zoom,
      offset.x,
      offset.y,
    );
    ctx.drawImage(image, box.x, box.y, box.w, box.h);
  }, [image, zoom, offset]);

  const save = async () => {
    if (!image) return;
    setBusy(true);
    try {
      await onDone(squareDataUrl(image, FRAME, zoom, offset.x, offset.y));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save that picture.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={Boolean(src)}
      title="Place your picture"
      subtitle="Zoom and drag until your face sits in the square."
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn ghost" onClick={() => setZoom(1)} disabled={busy || !image}>
            Reset
          </button>
          <span className="spacer" />
          <button type="button" className="btn ghost" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="button" className="btn primary" onClick={() => void save()} disabled={busy || !image}>
            {busy ? 'Saving…' : 'Use picture'}
          </button>
        </>
      }
    >
      <div className="cropper">
        <canvas
          ref={canvasRef}
          width={FRAME}
          height={FRAME}
          className={`cropper-canvas ${image ? 'ready' : ''}`}
          onPointerDown={(event) => {
            if (!image) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = { x: event.clientX, y: event.clientY, ox: offset.x, oy: offset.y };
          }}
          onPointerMove={(event) => {
            const start = drag.current;
            if (!start) return;
            const box = event.currentTarget.getBoundingClientRect();
            const ratio = FRAME / (box.width || FRAME);
            setOffset({
              x: start.ox + (event.clientX - start.x) * ratio,
              y: start.oy + (event.clientY - start.y) * ratio,
            });
          }}
          onPointerUp={() => {
            drag.current = null;
          }}
          onPointerCancel={() => {
            drag.current = null;
          }}
        />
        <label className="cropper-zoom">
          <span className="label">Zoom</span>
          <input
            type="range"
            min={1}
            max={3}
            step={0.01}
            value={zoom}
            onChange={(event) => setZoom(Number(event.target.value))}
            aria-label="Zoom the picture"
          />
          <span className="muted small mono">{zoom.toFixed(1)}×</span>
        </label>
        {error && <p className="inline-error">{error}</p>}
      </div>
    </Modal>
  );
}
