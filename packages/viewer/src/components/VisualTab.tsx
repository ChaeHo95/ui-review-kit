import { useRef, useState, type PointerEvent } from 'react';
import type { ScreenshotComparison } from '@ui-review-kit/core/types';
import { formatDiffPercent } from '../report-status';

type VisualMode = 'slider' | 'side-by-side' | 'pixel-diff';

type VisualTabProps = {
  screenshots: ScreenshotComparison;
  route: string;
  viewport: string;
};

export function VisualTab({ screenshots, route, viewport }: VisualTabProps) {
  const [mode, setMode] = useState<VisualMode>('slider');
  const [position, setPosition] = useState<number>(50);
  const draggingRef = useRef(false);
  const stageRef = useRef<HTMLDivElement | null>(null);

  const updatePositionFromClientX = (clientX: number) => {
    const stage = stageRef.current;
    if (!stage) {
      return;
    }
    const rect = stage.getBoundingClientRect();
    if (rect.width <= 0) {
      return;
    }
    const ratio = ((clientX - rect.left) / rect.width) * 100;
    const clamped = Math.max(0, Math.min(100, Math.round(ratio)));
    setPosition(clamped);
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    draggingRef.current = true;
    updatePositionFromClientX(event.clientX);
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) {
      return;
    }
    updatePositionFromClientX(event.clientX);
  };

  const handlePointerUp = () => {
    draggingRef.current = false;
  };

  return (
    <section className="panel" aria-label="Visual comparison">
      <div className="visual-toolbar">
        <div className="mode-switcher" role="group" aria-label="Visual comparison mode">
          <button
            type="button"
            className={`mode-button ${mode === 'slider' ? 'mode-button--active' : ''}`}
            aria-pressed={mode === 'slider'}
            onClick={() => setMode('slider')}
          >
            Slider
          </button>
          <button
            type="button"
            className={`mode-button ${mode === 'side-by-side' ? 'mode-button--active' : ''}`}
            aria-pressed={mode === 'side-by-side'}
            onClick={() => setMode('side-by-side')}
          >
            Side by side
          </button>
          <button
            type="button"
            className={`mode-button ${mode === 'pixel-diff' ? 'mode-button--active' : ''}`}
            aria-pressed={mode === 'pixel-diff'}
            onClick={() => setMode('pixel-diff')}
          >
            Pixel diff
          </button>
        </div>

        <div className="visual-stats">
          <span>Pixel diff: {formatDiffPercent(screenshots.diffRatio)}</span>
          <span>Changed pixels: {screenshots.diffPixels.toLocaleString()}</span>
          <span>
            Canvas: {screenshots.width} x {screenshots.height}
          </span>
        </div>
      </div>

      {mode === 'slider' && (
        <div className="slider-wrapper">
          <div className="slider-controls">
            <label htmlFor="visual-slider-range">Base / Head split ({position}%)</label>
            <input
              id="visual-slider-range"
              type="range"
              min={0}
              max={100}
              value={position}
              aria-label="Before and after comparison position"
              onChange={(event) => setPosition(Number(event.target.value))}
            />
          </div>

          <div
            ref={stageRef}
            className="slider-stage"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerLeave={handlePointerUp}
          >
            <img
              className="slider-image"
              src={screenshots.headDataUrl}
              alt={`Head screenshot for ${route} (${viewport})`}
              draggable={false}
            />
            <div className="slider-overlay" style={{ clipPath: `inset(0 ${100 - position}% 0 0)` }}>
              <img
                className="slider-image"
                src={screenshots.baseDataUrl}
                alt={`Base screenshot for ${route} (${viewport})`}
                draggable={false}
              />
            </div>
            <div className="slider-divider" style={{ left: `${position}%` }} aria-hidden="true">
              <span className="slider-handle" />
            </div>
            <span className="slider-tag slider-tag--base">Base</span>
            <span className="slider-tag slider-tag--head">Head</span>
          </div>
        </div>
      )}

      {mode === 'side-by-side' && (
        <div className="side-by-side-grid">
          <figure className="screenshot-figure">
            <figcaption>Base</figcaption>
            <img src={screenshots.baseDataUrl} alt={`Base screenshot for ${route} (${viewport})`} />
          </figure>
          <figure className="screenshot-figure">
            <figcaption>Head</figcaption>
            <img src={screenshots.headDataUrl} alt={`Head screenshot for ${route} (${viewport})`} />
          </figure>
        </div>
      )}

      {mode === 'pixel-diff' && (
        <figure className="screenshot-figure">
          <figcaption>Pixel diff heatmap</figcaption>
          <img src={screenshots.diffDataUrl} alt={`Pixel diff image for ${route} (${viewport})`} />
        </figure>
      )}
    </section>
  );
}
