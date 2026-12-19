import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { ScreenshotComparison } from '@ui-review-kit/core/types';
import { formatDiffPercent } from '../report-status';

type VisualMode = 'slider' | 'side-by-side' | 'pixel-diff';
type DiffBackground = 'head' | 'base' | 'mask';

type LightboxView = {
  title: string;
  baseSrc?: string;
  overlaySrc?: string;
  overlayOpacity?: number;
  maskOnly?: boolean;
};

type VisualTabProps = {
  screenshots: ScreenshotComparison;
  route: string;
  viewport: string;
  viewportWidth?: number;
};

const SLIDER_PRESETS = [0, 50, 100] as const;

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

function resolveFallbackViewportWidth(viewport: string): number | undefined {
  const normalized = viewport.trim().toLowerCase();
  if (normalized === 'mobile') {
    return 375;
  }
  if (normalized === 'desktop') {
    return 1440;
  }
  const match = /(?:^|:)(\d+)x\d+$/i.exec(normalized);
  if (match) {
    const parsed = Number.parseInt(match[1] ?? '', 10);
    if (Number.isSafeInteger(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return undefined;
}

export function VisualTab({ screenshots, route, viewport, viewportWidth }: VisualTabProps) {
  const [mode, setMode] = useState<VisualMode>('slider');
  const [position, setPosition] = useState<number>(50);
  const [diffBg, setDiffBg] = useState<DiffBackground>('head');
  const [diffOpacity, setDiffOpacity] = useState<number>(40);
  const [sideBySideHighlight, setSideBySideHighlight] = useState<boolean>(false);
  const [lightbox, setLightbox] = useState<LightboxView | null>(null);

  const closeRef = useRef<HTMLButtonElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);
  const stageRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!lightbox) {
      return;
    }
    const previous = document.activeElement;
    closeRef.current?.focus();
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Tab') {
        event.preventDefault();
        const target = document.activeElement === closeRef.current ? scrollRef : closeRef;
        target.current?.focus();
      } else if (event.key === 'Escape') {
        setLightbox(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, [lightbox]);

  const expectedWidth = viewportWidth ?? resolveFallbackViewportWidth(viewport);
  const overflowPx =
    expectedWidth !== undefined && screenshots.width > expectedWidth
      ? screenshots.width - expectedWidth
      : 0;
  const naturalMaxWidthStyle = { maxWidth: `min(100%, ${screenshots.width}px)` };

  const hasDimensionChange =
    screenshots.baseWidth !== undefined &&
    screenshots.baseHeight !== undefined &&
    screenshots.headWidth !== undefined &&
    screenshots.headHeight !== undefined &&
    (screenshots.baseWidth !== screenshots.headWidth ||
      screenshots.baseHeight !== screenshots.headHeight);

  const paddingSharePercent =
    screenshots.paddingDiffPixels !== undefined && screenshots.diffPixels > 0
      ? ((screenshots.paddingDiffPixels / screenshots.diffPixels) * 100).toFixed(1)
      : '0.0';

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

  const touchStart = useRef<number | null>(null);
  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    touchStart.current = event.pointerType === 'touch' ? event.clientX : null;
    draggingRef.current = true;
    if (typeof event.currentTarget.setPointerCapture === 'function') {
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Ignore pointer capture errors for synthetic test events.
      }
    }
    if (touchStart.current === null) updatePositionFromClientX(event.clientX);
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) {
      return;
    }
    if (touchStart.current !== null && Math.abs(event.clientX - touchStart.current) < 6) return;
    touchStart.current = null;
    updatePositionFromClientX(event.clientX);
  };

  const handlePointerRelease = (event: PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) {
      return;
    }
    if (touchStart.current !== null && event.type === 'pointerup')
      updatePositionFromClientX(event.clientX);
    touchStart.current = null;
    draggingRef.current = false;
    if (
      typeof event.currentTarget.hasPointerCapture === 'function' &&
      event.currentTarget.hasPointerCapture(event.pointerId)
    ) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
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

  const handleLightboxTriggerKeyDown = (
    event: KeyboardEvent<HTMLDivElement>,
    view: LightboxView,
  ) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      setLightbox(view);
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
          {mode === 'slider' && (
            <>
              <span className="split-readout">Split: {position}%</span>
              <div className="slider-presets" role="group" aria-label="Slider split presets">
                {SLIDER_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    className={`preset-button ${position === preset ? 'preset-button--active' : ''}`}
                    aria-pressed={position === preset}
                    onClick={() => setPosition(preset)}
                  >
                    {preset}%
                  </button>
                ))}
              </div>
            </>
          )}
          {overflowPx > 0 && <span className="overflow-badge">Overflow: +{overflowPx}px</span>}
          <span>Pixel diff: {formatDiffPercent(screenshots.diffRatio)}</span>
          <span>Changed pixels: {screenshots.diffPixels.toLocaleString()}</span>
          <span>
            Canvas: {screenshots.width} x {screenshots.height}
          </span>
        </div>
      </div>

      {hasDimensionChange && (
        <div className="dimension-summary-bar" aria-label="Dimension and overlap diff summary">
          <span>
            Size: {screenshots.baseWidth}x{screenshots.baseHeight} -&gt; {screenshots.headWidth}x
            {screenshots.headHeight}
          </span>
          {screenshots.overlapDiffRatio !== undefined &&
            screenshots.overlapDiffPixels !== undefined && (
              <span>
                Overlap diff: {formatDiffPercent(screenshots.overlapDiffRatio)} (
                {screenshots.overlapDiffPixels.toLocaleString()} px)
              </span>
            )}
          {screenshots.paddingDiffPixels !== undefined && (
            <span>
              Padding share: {paddingSharePercent}% (
              {screenshots.paddingDiffPixels.toLocaleString()} px)
            </span>
          )}
        </div>
      )}

      {mode === 'slider' && (
        <div className="visual-stage-frame">
          <div
            ref={stageRef}
            className="slider-stage"
            style={naturalMaxWidthStyle}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerRelease}
            onPointerCancel={handlePointerRelease}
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
            {overflowPx > 0 && expectedWidth !== undefined && (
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
            <div className="slider-labels-layer" aria-hidden="true">
              <div className="slider-sticky-labels">
                <span className="slider-tag">Base</span>
                <span className="slider-tag">Head</span>
              </div>
            </div>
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
            <span className="zoom-hint">Click any image to inspect at 1:1</span>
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
                <div
                  className="overlay-stage overlay-stage--zoomable"
                  style={naturalMaxWidthStyle}
                  role="button"
                  tabIndex={0}
                  aria-label={`Inspect Base screenshot for ${route} (${viewport}) at 1:1`}
                  onClick={() =>
                    setLightbox({
                      title: `Base: ${route} (${viewport})`,
                      baseSrc: screenshots.baseDataUrl,
                      overlaySrc: sideBySideHighlight ? screenshots.diffDataUrl : undefined,
                      overlayOpacity: 0.4,
                    })
                  }
                  onKeyDown={(event) =>
                    handleLightboxTriggerKeyDown(event, {
                      title: `Base: ${route} (${viewport})`,
                      baseSrc: screenshots.baseDataUrl,
                      overlaySrc: sideBySideHighlight ? screenshots.diffDataUrl : undefined,
                      overlayOpacity: 0.4,
                    })
                  }
                >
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
                  {overflowPx > 0 && expectedWidth !== undefined && (
                    <OverflowGuide expectedWidth={expectedWidth} actualWidth={screenshots.width} />
                  )}
                </div>
              </div>
            </figure>

            <figure className="screenshot-figure">
              <figcaption>Head</figcaption>
              <div className="visual-stage-frame visual-stage-frame--compact">
                <div
                  className="overlay-stage overlay-stage--zoomable"
                  style={naturalMaxWidthStyle}
                  role="button"
                  tabIndex={0}
                  aria-label={`Inspect Head screenshot for ${route} (${viewport}) at 1:1`}
                  onClick={() =>
                    setLightbox({
                      title: `Head: ${route} (${viewport})`,
                      baseSrc: screenshots.headDataUrl,
                      overlaySrc: sideBySideHighlight ? screenshots.diffDataUrl : undefined,
                      overlayOpacity: 0.4,
                    })
                  }
                  onKeyDown={(event) =>
                    handleLightboxTriggerKeyDown(event, {
                      title: `Head: ${route} (${viewport})`,
                      baseSrc: screenshots.headDataUrl,
                      overlaySrc: sideBySideHighlight ? screenshots.diffDataUrl : undefined,
                      overlayOpacity: 0.4,
                    })
                  }
                >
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
                  {overflowPx > 0 && expectedWidth !== undefined && (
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
              className={`overlay-stage overlay-stage--zoomable ${diffBg === 'mask' ? 'overlay-stage--mask-only' : ''}`}
              style={naturalMaxWidthStyle}
              role="button"
              tabIndex={0}
              aria-label={`Inspect Pixel diff for ${route} (${viewport}) at 1:1`}
              onClick={() =>
                setLightbox({
                  title: `Pixel diff (${diffBg}): ${route} (${viewport})`,
                  baseSrc:
                    diffBg === 'head'
                      ? screenshots.headDataUrl
                      : diffBg === 'base'
                        ? screenshots.baseDataUrl
                        : undefined,
                  overlaySrc: screenshots.diffDataUrl,
                  overlayOpacity: diffBg === 'mask' ? 1 : diffOpacity / 100,
                  maskOnly: diffBg === 'mask',
                })
              }
              onKeyDown={(event) =>
                handleLightboxTriggerKeyDown(event, {
                  title: `Pixel diff (${diffBg}): ${route} (${viewport})`,
                  baseSrc:
                    diffBg === 'head'
                      ? screenshots.headDataUrl
                      : diffBg === 'base'
                        ? screenshots.baseDataUrl
                        : undefined,
                  overlaySrc: screenshots.diffDataUrl,
                  overlayOpacity: diffBg === 'mask' ? 1 : diffOpacity / 100,
                  maskOnly: diffBg === 'mask',
                })
              }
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
              {overflowPx > 0 && expectedWidth !== undefined && (
                <OverflowGuide expectedWidth={expectedWidth} actualWidth={screenshots.width} />
              )}
            </div>
          </div>
        </>
      )}

      {lightbox && (
        <div
          className="lightbox-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={lightbox.title}
          onClick={() => setLightbox(null)}
        >
          <div className="lightbox-modal" onClick={(event) => event.stopPropagation()}>
            <div className="lightbox-header">
              <div className="lightbox-title-group">
                <strong>{lightbox.title}</strong>
                <span className="viewport-tag">
                  1:1 ({screenshots.width} x {screenshots.height})
                </span>
              </div>
              <button
                type="button"
                className="mode-button"
                ref={closeRef}
                aria-label="Close zoom modal"
                onClick={() => setLightbox(null)}
              >
                Close
              </button>
            </div>
            <div className="lightbox-body" ref={scrollRef} tabIndex={0}>
              <div
                className={`lightbox-canvas ${lightbox.maskOnly ? 'overlay-stage--mask-only' : ''}`}
                style={{ width: `${screenshots.width}px` }}
              >
                {lightbox.baseSrc && (
                  <img className="lightbox-image" src={lightbox.baseSrc} alt={lightbox.title} />
                )}
                {lightbox.overlaySrc && (
                  <img
                    className={lightbox.maskOnly ? 'lightbox-image' : 'diff-mask-overlay'}
                    src={lightbox.overlaySrc}
                    alt={lightbox.maskOnly ? lightbox.title : ''}
                    aria-hidden={lightbox.maskOnly ? undefined : true}
                    style={{ opacity: lightbox.overlayOpacity ?? 1 }}
                  />
                )}
                {overflowPx > 0 && expectedWidth !== undefined && (
                  <OverflowGuide expectedWidth={expectedWidth} actualWidth={screenshots.width} />
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
