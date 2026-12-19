import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { ScreenshotComparison } from '@ui-review-kit/core/types';
import { formatDiffPercent } from '../report-status';

type VisualMode = 'slider' | 'side-by-side' | 'pixel-diff';
type DiffBackground = 'head' | 'base' | 'mask';

type VisualTabProps = {
  screenshots: ScreenshotComparison;
  route: string;
  viewport: string;
  viewportWidth?: number;
};

function clampPosition(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

function OverflowGuide({
  expectedWidth,
  actualWidth,
}: {
  expectedWidth: number;
  actualWidth: number;
}) {
  const percent = (expectedWidth / actualWidth) * 100;
  return (
    <div className="overflow-guide" style={{ left: `${percent}%` }} aria-hidden="true">
      <span className="overflow-guide-label">{expectedWidth}px viewport</span>
    </div>
  );
}

export function VisualTab({ screenshots, route, viewport, viewportWidth }: VisualTabProps) {
  const [mode, setMode] = useState<VisualMode>('slider');
  const [position, setPosition] = useState<number>(50);
  const [diffBg, setDiffBg] = useState<DiffBackground>('head');
  const [diffOpacity, setDiffOpacity] = useState<number>(40);
  const [sideBySideHighlight, setSideBySideHighlight] = useState<boolean>(false);

  const draggingRef = useRef(false);
  const stageRef = useRef<HTMLDivElement | null>(null);

  const expectedWidth = viewportWidth ?? (viewport === 'mobile' ? 375 : 1440);
  const overflowPx =
    viewport === 'mobile' && screenshots.width > expectedWidth
      ? screenshots.width - expectedWidth
      : 0;
  const naturalMaxWidthStyle = { maxWidth: `min(100%, ${screenshots.width}px)` };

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
    setPosition(clampPosition(ratio));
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

  const handleSliderKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 10 : 1;
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      setPosition((current) => clampPosition(current - step));
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      setPosition((current) => clampPosition(current + step));
    } else if (event.key === 'Home') {
      event.preventDefault();
      setPosition(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      setPosition(100);
    }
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
          {mode === 'slider' && <span className="split-readout">Split: {position}%</span>}
          {overflowPx > 0 && <span className="overflow-badge">Overflow: +{overflowPx}px</span>}
          <span>Pixel diff: {formatDiffPercent(screenshots.diffRatio)}</span>
          <span>Changed pixels: {screenshots.diffPixels.toLocaleString()}</span>
          <span>
            Canvas: {screenshots.width} x {screenshots.height}
          </span>
        </div>
      </div>

      {mode === 'slider' && (
        <div className="visual-stage-frame">
          <div
            ref={stageRef}
            className="slider-stage"
            style={naturalMaxWidthStyle}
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
            {overflowPx > 0 && (
              <OverflowGuide expectedWidth={expectedWidth} actualWidth={screenshots.width} />
            )}
            <div
              className="slider-divider"
              style={{ left: `${position}%` }}
              role="slider"
              tabIndex={0}
              aria-label="Before and after comparison position"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={position}
              aria-valuetext={`${position}%`}
              onKeyDown={handleSliderKeyDown}
            >
              <span className="slider-handle" aria-hidden="true">
                ↔
              </span>
            </div>
            <span className="slider-tag slider-tag--base">Base</span>
            <span className="slider-tag slider-tag--head">Head</span>
          </div>
        </div>
      )}

      {mode === 'side-by-side' && (
        <>
          <div className="diff-subtoolbar">
            <button
              type="button"
              className={`toggle-button ${sideBySideHighlight ? 'toggle-button--active' : ''}`}
              aria-pressed={sideBySideHighlight}
              onClick={() => setSideBySideHighlight((current) => !current)}
            >
              Highlight diff
            </button>
            {sideBySideHighlight && (
              <span className="diff-legend">
                <span className="diff-swatch" aria-hidden="true" />
                <span>Changed pixels (40%)</span>
              </span>
            )}
          </div>

          <div className="side-by-side-grid">
            <figure className="screenshot-figure">
              <figcaption>Base</figcaption>
              <div className="visual-stage-frame visual-stage-frame--compact">
                <div className="overlay-stage" style={naturalMaxWidthStyle}>
                  <img
                    className="stage-image"
                    src={screenshots.baseDataUrl}
                    alt={`Base screenshot for ${route} (${viewport})`}
                  />
                  {sideBySideHighlight && (
                    <img
                      className="diff-mask-overlay"
                      src={screenshots.diffDataUrl}
                      alt=""
                      aria-hidden="true"
                      style={{ opacity: 0.4 }}
                    />
                  )}
                  {overflowPx > 0 && (
                    <OverflowGuide expectedWidth={expectedWidth} actualWidth={screenshots.width} />
                  )}
                </div>
              </div>
            </figure>

            <figure className="screenshot-figure">
              <figcaption>Head</figcaption>
              <div className="visual-stage-frame visual-stage-frame--compact">
                <div className="overlay-stage" style={naturalMaxWidthStyle}>
                  <img
                    className="stage-image"
                    src={screenshots.headDataUrl}
                    alt={`Head screenshot for ${route} (${viewport})`}
                  />
                  {sideBySideHighlight && (
                    <img
                      className="diff-mask-overlay"
                      src={screenshots.diffDataUrl}
                      alt=""
                      aria-hidden="true"
                      style={{ opacity: 0.4 }}
                    />
                  )}
                  {overflowPx > 0 && (
                    <OverflowGuide expectedWidth={expectedWidth} actualWidth={screenshots.width} />
                  )}
                </div>
              </div>
            </figure>
          </div>
        </>
      )}

      {mode === 'pixel-diff' && (
        <>
          <div className="diff-subtoolbar">
            <div className="segmented-inline" role="group" aria-label="Pixel diff background">
              <button
                type="button"
                className={`segment-inline-btn ${diffBg === 'head' ? 'segment-inline-btn--active' : ''}`}
                aria-pressed={diffBg === 'head'}
                onClick={() => setDiffBg('head')}
              >
                On Head
              </button>
              <button
                type="button"
                className={`segment-inline-btn ${diffBg === 'base' ? 'segment-inline-btn--active' : ''}`}
                aria-pressed={diffBg === 'base'}
                onClick={() => setDiffBg('base')}
              >
                On Base
              </button>
              <button
                type="button"
                className={`segment-inline-btn ${diffBg === 'mask' ? 'segment-inline-btn--active' : ''}`}
                aria-pressed={diffBg === 'mask'}
                onClick={() => setDiffBg('mask')}
              >
                Mask only
              </button>
            </div>

            <label className="opacity-control">
              <span>Opacity: {diffBg === 'mask' ? 100 : diffOpacity}%</span>
              <input
                type="range"
                min={0}
                max={100}
                value={diffOpacity}
                disabled={diffBg === 'mask'}
                aria-label="Diff mask opacity"
                onChange={(event) => setDiffOpacity(Number(event.target.value))}
              />
            </label>

            <span className="diff-legend">
              <span className="diff-swatch" aria-hidden="true" />
              <span>Changed pixels</span>
            </span>
          </div>

          <div className="visual-stage-frame">
            <div
              className={`overlay-stage ${diffBg === 'mask' ? 'overlay-stage--mask-only' : ''}`}
              style={naturalMaxWidthStyle}
            >
              {diffBg === 'head' && (
                <img
                  className="stage-image"
                  src={screenshots.headDataUrl}
                  alt={`Head screenshot for ${route} (${viewport})`}
                />
              )}
              {diffBg === 'base' && (
                <img
                  className="stage-image"
                  src={screenshots.baseDataUrl}
                  alt={`Base screenshot for ${route} (${viewport})`}
                />
              )}
              <img
                className={diffBg === 'mask' ? 'stage-image' : 'diff-mask-overlay'}
                src={screenshots.diffDataUrl}
                alt={`Changed pixels mask for ${route} (${viewport})`}
                style={{ opacity: diffBg === 'mask' ? 1 : diffOpacity / 100 }}
              />
              {overflowPx > 0 && (
                <OverflowGuide expectedWidth={expectedWidth} actualWidth={screenshots.width} />
              )}
            </div>
          </div>
        </>
      )}
    </section>
  );
}
