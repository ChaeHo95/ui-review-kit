import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import type { DiffRegion, ScreenshotComparison } from '@ui-review-kit/core/types';
import { formatDiffPercent } from '../report-status';
import { isCompositionKey, isTypingTarget, shortcutKey, useFocusTrap } from '../use-focus-trap';
import { StepButton } from './StepButton';

export type VisualMode = 'slider' | 'side-by-side' | 'overlay' | 'blink' | 'onion';
export type OverlayBackground = 'head' | 'base' | 'mask';
type Side = 'base' | 'head';

export type VisualSettings = {
  /** null picks Overlay for checks with changed pixels and Slider otherwise. */
  mode: VisualMode | null;
  zoom: 'fit' | number;
  split: number;
  overlayBackground: OverlayBackground;
  /** Null follows the zoom: a stronger tint when the page is shown small. */
  overlayOpacity: number | null;
  dim: boolean;
  grayscale: boolean;
  highlight: boolean;
  onionOpacity: number;
  blinkAuto: boolean;
};

export const DEFAULT_VISUAL_SETTINGS: VisualSettings = {
  mode: null,
  zoom: 'fit',
  split: 0.5,
  overlayBackground: 'head',
  // A translucent tint over a gray page keeps the changed content readable under the highlight.
  overlayOpacity: null,
  dim: false,
  grayscale: true,
  highlight: false,
  onionOpacity: 50,
  blinkAuto: false,
};

type VisualTabProps = {
  screenshots: ScreenshotComparison;
  route: string;
  viewport: string;
  viewportWidth?: number;
  captureWarnings?: string[];
  settings: VisualSettings;
  onSettingsChange: (settings: VisualSettings) => void;
  /** Single-key shortcuts are off while another dialog is open or the user disabled them. */
  shortcutsDisabled?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
};

const MODES: Array<{ id: VisualMode; label: string }> = [
  { id: 'slider', label: 'Slider' },
  { id: 'side-by-side', label: 'Side by side' },
  { id: 'overlay', label: 'Overlay' },
  { id: 'blink', label: 'Blink' },
  { id: 'onion', label: 'Onion' },
];
const SLIDER_PRESETS = [0, 50, 100] as const;
const ZOOM_STEPS = [0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4];
const STAGE_PADDING = 16;
const MINIMAP_WIDTH = 14;
const STAGE_GAP = 8;
const PANE_BORDER = 1;
const SCROLLBAR_ALLOWANCE = 16;
const REGION_BOX_MARGIN = 4;
const BLINK_INTERVAL_MS = 650;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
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

function scrollElementTo(element: HTMLElement, left: number, top: number): void {
  if (typeof element.scrollTo === 'function') {
    element.scrollTo({ left, top });
  } else {
    element.scrollLeft = left;
    element.scrollTop = top;
  }
}

type Geometry = {
  canvasWidth: number;
  canvasHeight: number;
  zoom: number;
};

type ShotProps = Geometry & {
  side: Side;
  src: string;
  width: number;
  height: number;
  alt: string;
  grayscale?: boolean;
  hidden?: boolean;
  opacity?: number;
};

/**
 * One screenshot placed top-left on the shared canvas at an exact pixel scale. Canvas area the
 * screenshot does not cover shows a hatch pattern, so padding is never mistaken for page content.
 */
function Shot({
  side,
  src,
  width,
  height,
  alt,
  canvasWidth,
  canvasHeight,
  zoom,
  grayscale = false,
  hidden = false,
  opacity,
}: ShotProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const [natural, setNatural] = useState<{ src: string; width: number; height: number } | null>(
    null,
  );

  // Reports written before 0.4 embed screenshots already padded to the canvas size.
  const isPrePadded =
    natural?.src === src && natural.width === canvasWidth && natural.height === canvasHeight;
  const drawWidth = isPrePadded ? canvasWidth : width;
  const drawHeight = isPrePadded ? canvasHeight : height;
  const label = side === 'base' ? 'Base' : 'Head';
  const missingBottom = canvasHeight - height;
  const missingRight = canvasWidth - width;

  return (
    <div
      className={`shot shot--${side}`}
      style={{
        width: canvasWidth * zoom,
        height: canvasHeight * zoom,
        visibility: hidden ? 'hidden' : undefined,
        opacity,
      }}
    >
      {failedSrc === src ? (
        <div className="shot-error" role="img" aria-label={alt}>
          {label} screenshot could not be displayed.
        </div>
      ) : (
        <img
          className={`shot-image ${zoom > 1 ? 'shot-image--pixelated' : ''} ${grayscale ? 'shot-image--grayscale' : ''}`}
          src={src}
          alt={alt}
          draggable={false}
          style={{ width: drawWidth * zoom, height: drawHeight * zoom }}
          onLoad={(event) =>
            setNatural({
              src,
              width: event.currentTarget.naturalWidth,
              height: event.currentTarget.naturalHeight,
            })
          }
          onError={() => setFailedSrc(src)}
        />
      )}
      {missingBottom * zoom >= 24 && (
        <span className="padding-label" style={{ top: height * zoom + 6, left: 8 }}>
          {`Not in ${side} (+${missingBottom}px)`}
        </span>
      )}
      {missingRight * zoom >= 120 && (
        <span className="padding-label" style={{ top: 8, left: width * zoom + 6 }}>
          {`Not in ${side} (+${missingRight}px)`}
        </span>
      )}
    </div>
  );
}

function DiffLayer({
  src,
  alt,
  opacity,
  canvasWidth,
  canvasHeight,
  zoom,
}: Geometry & { src: string; alt: string; opacity: number }) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  if (failedSrc === src) {
    return null;
  }
  return (
    <img
      className={`diff-mask-overlay ${zoom > 1 ? 'shot-image--pixelated' : ''}`}
      src={src}
      alt={alt}
      aria-hidden={alt === '' ? true : undefined}
      draggable={false}
      style={{ width: canvasWidth * zoom, height: canvasHeight * zoom, opacity }}
      onError={() => setFailedSrc(src)}
    />
  );
}

function RegionBoxes({
  regions,
  activeRegion,
  zoom,
}: {
  regions: DiffRegion[];
  activeRegion: number;
  zoom: number;
}) {
  return (
    <>
      {regions.map((region, index) => (
        <div
          key={`${region.x}:${region.y}:${index}`}
          className={`region-box ${index === activeRegion ? 'region-box--active' : ''}`}
          aria-hidden="true"
          style={{
            left: region.x * zoom - REGION_BOX_MARGIN,
            top: region.y * zoom - REGION_BOX_MARGIN,
            width: region.width * zoom + REGION_BOX_MARGIN * 2,
            height: region.height * zoom + REGION_BOX_MARGIN * 2,
          }}
        />
      ))}
    </>
  );
}

function OverflowGuide({ expectedWidth, zoom }: { expectedWidth: number; zoom: number }) {
  return (
    <div className="overflow-guide" style={{ left: expectedWidth * zoom }} aria-hidden="true">
      <span className="overflow-guide-label">{`${expectedWidth}px viewport`}</span>
    </div>
  );
}

export function VisualTab({
  screenshots,
  route,
  viewport,
  viewportWidth,
  captureWarnings,
  settings,
  onSettingsChange,
  shortcutsDisabled = false,
  onExpandedChange,
}: VisualTabProps) {
  const [areaWidth, setAreaWidth] = useState(0);
  const [activeRegion, setActiveRegion] = useState(-1);
  const [blinkSide, setBlinkSide] = useState<Side>('head');
  const [expanded, setExpanded] = useState(false);

  const sectionRef = useRef<HTMLElement>(null);
  const areaRef = useRef<HTMLDivElement>(null);
  const paneRefs = useRef<Array<HTMLDivElement | null>>([null, null]);
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const touchStartRef = useRef<number | null>(null);

  useFocusTrap(sectionRef, expanded);

  const canvasWidth = screenshots.width;
  const canvasHeight = screenshots.height;
  const baseWidth = screenshots.baseWidth ?? canvasWidth;
  const baseHeight = screenshots.baseHeight ?? canvasHeight;
  const headWidth = screenshots.headWidth ?? canvasWidth;
  const headHeight = screenshots.headHeight ?? canvasHeight;
  const regions = screenshots.regions ?? [];
  const mode: VisualMode = settings.mode ?? (screenshots.diffPixels > 0 ? 'overlay' : 'slider');
  const paneCount = mode === 'side-by-side' ? 2 : 1;

  // Width left for one pane after the minimap, the gaps between flex items, and the pane border.
  const minimapSpace = regions.length > 0 ? MINIMAP_WIDTH + STAGE_GAP : 0;
  const paneWidth = (areaWidth - minimapSpace - STAGE_GAP * (paneCount - 1)) / paneCount;
  const fitZoom =
    areaWidth > 0 && canvasWidth > 0
      ? clamp(
          (paneWidth - PANE_BORDER * 2 - STAGE_PADDING * 2 - SCROLLBAR_ALLOWANCE) / canvasWidth,
          0.05,
          1,
        )
      : 1;
  const zoom = settings.zoom === 'fit' ? fitZoom : settings.zoom;
  const geometry: Geometry = { canvasWidth, canvasHeight, zoom };

  const update = (patch: Partial<VisualSettings>) => onSettingsChange({ ...settings, ...patch });

  useEffect(() => {
    const area = areaRef.current;
    if (!area) {
      return;
    }
    setAreaWidth(area.clientWidth);
    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(() => setAreaWidth(area.clientWidth));
    observer.observe(area);
    return () => observer.disconnect();
  }, [expanded]);

  const expandedChangeRef = useRef(onExpandedChange);
  expandedChangeRef.current = onExpandedChange;
  useEffect(() => {
    expandedChangeRef.current?.(expanded);
    return () => expandedChangeRef.current?.(false);
  }, [expanded]);

  useEffect(() => {
    if (mode !== 'blink' || !settings.blinkAuto) {
      return;
    }
    const timer = setInterval(
      () => setBlinkSide((current) => (current === 'head' ? 'base' : 'head')),
      BLINK_INTERVAL_MS,
    );
    return () => clearInterval(timer);
  }, [mode, settings.blinkAuto]);

  const stepZoom = (direction: 1 | -1) => {
    const next =
      direction > 0
        ? ZOOM_STEPS.find((step) => step > zoom + 0.001)
        : [...ZOOM_STEPS].reverse().find((step) => step < zoom - 0.001);
    if (next !== undefined) {
      update({ zoom: next });
    }
  };

  const goToRegion = (index: number) => {
    const region = regions[index];
    if (!region) {
      return;
    }
    setActiveRegion(index);
    for (const pane of paneRefs.current) {
      if (!pane) {
        continue;
      }
      scrollElementTo(
        pane,
        STAGE_PADDING + (region.x + region.width / 2) * zoom - pane.clientWidth / 2,
        STAGE_PADDING + (region.y + region.height / 2) * zoom - pane.clientHeight / 2,
      );
    }
  };

  const stepRegion = (direction: 1 | -1) => {
    if (regions.length === 0) {
      return;
    }
    const next =
      activeRegion < 0
        ? direction > 0
          ? 0
          : regions.length - 1
        : (activeRegion + direction + regions.length) % regions.length;
    goToRegion(next);
  };

  const toggleBlink = () => {
    if (mode !== 'blink') {
      update({ mode: 'blink' });
      setBlinkSide('base');
    } else {
      setBlinkSide((current) => (current === 'head' ? 'base' : 'head'));
    }
  };

  // The window listener below reads the latest closures through this ref.
  const shortcutsRef = useRef<(event: globalThis.KeyboardEvent) => void>(() => undefined);
  shortcutsRef.current = (event) => {
    if (isCompositionKey(event)) return;
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) {
      return;
    }
    if (event.key === 'Escape' && expanded) {
      event.preventDefault();
      setExpanded(false);
      return;
    }
    if (shortcutsDisabled || isTypingTarget(event.target)) {
      return;
    }
    switch (shortcutKey(event)) {
      case ']':
        stepRegion(1);
        break;
      case '[':
        stepRegion(-1);
        break;
      case '+':
      case '=':
        stepZoom(1);
        break;
      case '-':
        stepZoom(-1);
        break;
      case '0':
        update({ zoom: 'fit' });
        break;
      case 'b': {
        // The slider handle goes away with Slider mode; focus then stays on the stage.
        const inStage = sectionRef.current?.contains(document.activeElement);
        toggleBlink();
        if (inStage) {
          setTimeout(() => {
            if (document.activeElement === document.body) {
              paneRefs.current[0]?.focus({ preventScroll: true });
            }
          }, 0);
        }
        break;
      }
      case 'f':
        setExpanded((current) => !current);
        break;
      default:
        return;
    }
    event.preventDefault();
  };

  useEffect(() => {
    const handleKeyDown = (event: globalThis.KeyboardEvent) => shortcutsRef.current(event);
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // The canvas point at the middle of the scroll area. Zooming keeps this point in place, so a
  // zoom step on a 5,000px page does not throw the reader to another part of the screenshot.
  // The same holds when Side by side replaces the scroll area with two new ones.
  const centerRef = useRef<{ x: number; y: number } | null>(null);
  const zoomRef = useRef(zoom);
  const paneCountRef = useRef(paneCount);
  // A canvas narrower than its scroll area is centered, so its origin is measured, not assumed.
  const canvasOrigin = (pane: HTMLElement) => {
    const canvas = pane.querySelector('.stage-canvas');
    const paneRect = pane.getBoundingClientRect();
    const rect = canvas?.getBoundingClientRect();
    return rect
      ? {
          x: rect.left - paneRect.left + pane.scrollLeft,
          y: rect.top - paneRect.top + pane.scrollTop,
        }
      : { x: STAGE_PADDING, y: STAGE_PADDING };
  };
  useLayoutEffect(() => {
    const previousZoom = zoomRef.current;
    const previousPaneCount = paneCountRef.current;
    zoomRef.current = zoom;
    paneCountRef.current = paneCount;
    if (previousZoom === zoom && previousPaneCount === paneCount) {
      return;
    }
    for (const pane of paneRefs.current) {
      if (!pane) {
        continue;
      }
      // Before the first scroll the reader is looking at the top of the page.
      const center = centerRef.current ?? {
        x: canvasWidth / 2,
        y: Math.min(canvasHeight, pane.clientHeight / 2 / previousZoom),
      };
      const origin = canvasOrigin(pane);
      scrollElementTo(
        pane,
        origin.x + center.x * zoom - pane.clientWidth / 2,
        origin.y + center.y * zoom - pane.clientHeight / 2,
      );
    }
  }, [zoom, paneCount, canvasWidth, canvasHeight]);

  const handlePaneScroll = (index: number) => {
    const source = paneRefs.current[index];
    if (source && zoomRef.current > 0) {
      const origin = canvasOrigin(source);
      const clamp = (value: number, max: number) => Math.min(max, Math.max(0, value));
      centerRef.current = {
        x: clamp(
          (source.scrollLeft + source.clientWidth / 2 - origin.x) / zoomRef.current,
          canvasWidth,
        ),
        y: clamp(
          (source.scrollTop + source.clientHeight / 2 - origin.y) / zoomRef.current,
          canvasHeight,
        ),
      };
    }
    const target = paneRefs.current[1 - index];
    if (!source || !target) {
      return;
    }
    if (target.scrollTop !== source.scrollTop) {
      target.scrollTop = source.scrollTop;
    }
    if (target.scrollLeft !== source.scrollLeft) {
      target.scrollLeft = source.scrollLeft;
    }
  };

  const updateSplitFromClientX = (clientX: number) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) {
      return;
    }
    update({ split: clamp((clientX - rect.left) / rect.width, 0, 1) });
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    touchStartRef.current = event.pointerType === 'touch' ? event.clientX : null;
    draggingRef.current = true;
    if (typeof event.currentTarget.setPointerCapture === 'function') {
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Ignore pointer capture errors for synthetic test events.
      }
    }
    if (touchStartRef.current === null) {
      updateSplitFromClientX(event.clientX);
    }
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) {
      return;
    }
    // A small touch movement is a vertical scroll attempt, not a drag.
    if (touchStartRef.current !== null && Math.abs(event.clientX - touchStartRef.current) < 6) {
      return;
    }
    touchStartRef.current = null;
    updateSplitFromClientX(event.clientX);
  };

  const handlePointerRelease = (event: PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) {
      return;
    }
    if (touchStartRef.current !== null && event.type === 'pointerup') {
      updateSplitFromClientX(event.clientX);
    }
    touchStartRef.current = null;
    draggingRef.current = false;
    if (
      typeof event.currentTarget.hasPointerCapture === 'function' &&
      event.currentTarget.hasPointerCapture(event.pointerId)
    ) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const handleSliderKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const pixel = canvasWidth > 0 ? 1 / canvasWidth : 0.01;
    let next: number;
    switch (event.key) {
      case 'ArrowLeft':
        next = settings.split - pixel * (event.shiftKey ? 10 : 1);
        break;
      case 'ArrowRight':
        next = settings.split + pixel * (event.shiftKey ? 10 : 1);
        break;
      case 'PageDown':
        next = settings.split - 0.1;
        break;
      case 'PageUp':
        next = settings.split + 0.1;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    update({ split: clamp(next, 0, 1) });
  };

  const expectedWidth = viewportWidth ?? resolveFallbackViewportWidth(viewport);
  const overflowPx =
    expectedWidth !== undefined && canvasWidth > expectedWidth ? canvasWidth - expectedWidth : 0;
  const overflowGuide =
    overflowPx > 0 && expectedWidth !== undefined ? (
      <OverflowGuide expectedWidth={expectedWidth} zoom={zoom} />
    ) : null;

  const hasDimensionChange =
    screenshots.baseWidth !== undefined &&
    screenshots.baseHeight !== undefined &&
    screenshots.headWidth !== undefined &&
    screenshots.headHeight !== undefined &&
    (baseWidth !== headWidth || baseHeight !== headHeight);
  const paddingSharePercent =
    screenshots.paddingDiffPixels !== undefined && screenshots.diffPixels > 0
      ? ((screenshots.paddingDiffPixels / screenshots.diffPixels) * 100).toFixed(1)
      : '0.0';
  const shift = screenshots.verticalShift;
  // Below half size a 60% tint fades into dark pages, so the default is stronger there.
  const overlayOpacity = settings.overlayOpacity ?? (zoom < 0.5 ? 85 : 60);
  const splitPercent = Math.round(settings.split * 100);
  const splitPixels = Math.round(settings.split * canvasWidth);
  const label = `${route} (${viewport})`;

  const baseShot = (extra: Partial<ShotProps> = {}) => (
    <Shot
      {...geometry}
      side="base"
      src={screenshots.baseDataUrl}
      width={baseWidth}
      height={baseHeight}
      alt={`Base screenshot for ${label}`}
      {...extra}
    />
  );
  const headShot = (extra: Partial<ShotProps> = {}) => (
    <Shot
      {...geometry}
      side="head"
      src={screenshots.headDataUrl}
      width={headWidth}
      height={headHeight}
      alt={`Head screenshot for ${label}`}
      {...extra}
    />
  );
  const diffLayer = (opacity: number, alt = '') => (
    <DiffLayer {...geometry} src={screenshots.diffDataUrl} alt={alt} opacity={opacity} />
  );
  const regionBoxes = <RegionBoxes regions={regions} activeRegion={activeRegion} zoom={zoom} />;
  // Modes without the highlight still mark the region that [ and ] moved to.
  const activeBox = (
    <RegionBoxes
      regions={regions.slice(activeRegion, activeRegion + 1)}
      activeRegion={0}
      zoom={zoom}
    />
  );

  const pane = (index: number, children: ReactNode, caption?: string, className = '') => (
    <div className="stage-pane">
      {caption && <span className="stage-pane-caption">{caption}</span>}
      <div
        ref={(element) => {
          paneRefs.current[index] = element;
        }}
        className="stage-viewport"
        tabIndex={0}
        role="group"
        aria-label={`${caption ?? 'Comparison'} scroll area for ${label}`}
        onScroll={() => handlePaneScroll(index)}
      >
        <div
          className={`stage-canvas ${className}`}
          style={{ width: canvasWidth * zoom, height: canvasHeight * zoom }}
        >
          {children}
        </div>
      </div>
    </div>
  );

  let stage: ReactNode;
  if (mode === 'slider') {
    stage = (
      <div className="stage-pane">
        <div className="stage-side-tags" aria-hidden="true">
          <span className="slider-tag">Base</span>
          <span className="slider-tag">Head</span>
        </div>
        <div
          ref={(element) => {
            paneRefs.current[0] = element;
            paneRefs.current[1] = null;
          }}
          className="stage-viewport"
          tabIndex={0}
          role="group"
          aria-label={`Slider scroll area for ${label}`}
          onScroll={() => handlePaneScroll(0)}
        >
          <div
            ref={canvasRef}
            className="stage-canvas slider-stage"
            style={{ width: canvasWidth * zoom, height: canvasHeight * zoom }}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerRelease}
            onPointerCancel={handlePointerRelease}
          >
            {headShot()}
            <div
              className="slider-overlay"
              style={{
                clipPath: `inset(0 ${(1 - settings.split) * canvasWidth * zoom}px 0 0)`,
              }}
            >
              {baseShot()}
            </div>
            {overflowGuide}
            {activeRegion >= 0 && activeBox}
            <div
              className="slider-divider"
              style={{ left: settings.split * canvasWidth * zoom }}
              role="slider"
              tabIndex={0}
              aria-label="Before and after comparison position"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={splitPercent}
              aria-valuetext={`${splitPercent}% (${splitPixels}px of ${canvasWidth}px)`}
              onKeyDown={handleSliderKeyDown}
            >
              <span className="slider-handle" aria-hidden="true">
                {'\u2194'}
              </span>
            </div>
          </div>
        </div>
      </div>
    );
  } else if (mode === 'side-by-side') {
    const highlight = settings.highlight ? (
      <>
        {diffLayer(0.55)}
        {regionBoxes}
      </>
    ) : (
      activeRegion >= 0 && activeBox
    );
    stage = (
      <>
        {pane(
          0,
          <>
            {baseShot()}
            {highlight}
            {overflowGuide}
          </>,
          'Base',
        )}
        {pane(
          1,
          <>
            {headShot()}
            {highlight}
            {overflowGuide}
          </>,
          'Head',
        )}
      </>
    );
  } else if (mode === 'overlay') {
    const background = settings.overlayBackground;
    stage = pane(
      0,
      <>
        {background === 'head' && headShot({ grayscale: settings.grayscale })}
        {background === 'base' && baseShot({ grayscale: settings.grayscale })}
        {background !== 'mask' && settings.dim && <div className="stage-scrim" />}
        {diffLayer(
          background === 'mask' ? 1 : overlayOpacity / 100,
          `Changed pixels mask for ${label}`,
        )}
        {regionBoxes}
        {overflowGuide}
      </>,
      undefined,
      background === 'mask' ? 'stage-canvas--mask-only' : '',
    );
  } else if (mode === 'blink') {
    stage = pane(
      0,
      <>
        {baseShot({ hidden: blinkSide !== 'base' })}
        <div className="stage-layer">{headShot({ hidden: blinkSide !== 'head' })}</div>
        {overflowGuide}
        {activeRegion >= 0 && activeBox}
      </>,
      blinkSide === 'base' ? 'Base' : 'Head',
    );
  } else {
    stage = pane(
      0,
      <>
        {baseShot()}
        <div className="stage-layer">{headShot({ opacity: settings.onionOpacity / 100 })}</div>
        {overflowGuide}
        {activeRegion >= 0 && activeBox}
      </>,
    );
  }

  return (
    <section
      ref={sectionRef}
      className={`panel panel--visual ${expanded ? 'panel--expanded' : ''}`}
      aria-label={expanded ? `Expanded visual comparison for ${label}` : 'Visual comparison'}
      role={expanded ? 'dialog' : undefined}
      aria-modal={expanded ? true : undefined}
    >
      <div className="visual-toolbar">
        <div className="mode-switcher" role="group" aria-label="Visual comparison mode">
          {MODES.map(({ id, label: modeLabel }) => (
            <button
              key={id}
              type="button"
              className={`mode-button ${mode === id ? 'mode-button--active' : ''}`}
              aria-pressed={mode === id}
              onClick={() => update({ mode: id })}
            >
              {modeLabel}
            </button>
          ))}
        </div>

        <div className="toolbar-group" role="group" aria-label="Zoom">
          <StepButton
            className="tool-button tool-button--icon"
            aria-label="Zoom out"
            atEnd={zoom <= (ZOOM_STEPS[0] ?? 0) + 0.001}
            onClick={() => stepZoom(-1)}
          >
            {'\u2212'}
          </StepButton>
          <span className="zoom-readout" aria-live="polite">
            {`${Math.round(zoom * 100)}%`}
          </span>
          <StepButton
            className="tool-button tool-button--icon"
            aria-label="Zoom in"
            atEnd={zoom >= (ZOOM_STEPS[ZOOM_STEPS.length - 1] ?? 0) - 0.001}
            onClick={() => stepZoom(1)}
          >
            +
          </StepButton>
          <button
            type="button"
            className={`tool-button ${settings.zoom === 'fit' ? 'tool-button--active' : ''}`}
            aria-pressed={settings.zoom === 'fit'}
            title="Fit to width (0)"
            onClick={() => update({ zoom: 'fit' })}
          >
            Fit
          </button>
          <button
            type="button"
            className={`tool-button ${settings.zoom === 1 ? 'tool-button--active' : ''}`}
            aria-pressed={settings.zoom === 1}
            title="Actual pixels"
            onClick={() => update({ zoom: 1 })}
          >
            1:1
          </button>
        </div>

        {regions.length > 0 && (
          <div className="toolbar-group" role="group" aria-label="Changed regions">
            <button
              type="button"
              className="tool-button tool-button--icon"
              aria-label="Previous changed region"
              title="Previous changed region ([)"
              onClick={() => stepRegion(-1)}
            >
              {'\u2039'}
            </button>
            <span className="zoom-readout" aria-live="polite">
              {activeRegion >= 0
                ? `Region ${activeRegion + 1} of ${regions.length}`
                : `${regions.length} ${regions.length === 1 ? 'region' : 'regions'}`}
            </span>
            <button
              type="button"
              className="tool-button tool-button--icon"
              aria-label="Next changed region"
              title="Next changed region (])"
              onClick={() => stepRegion(1)}
            >
              {'\u203a'}
            </button>
          </div>
        )}

        <button
          type="button"
          className="tool-button toolbar-expand"
          aria-label={
            expanded ? 'Close expanded comparison' : 'Expand comparison to the full window'
          }
          title="Toggle full window (F)"
          onClick={(event) => {
            event.currentTarget.focus({ preventScroll: true });
            setExpanded((current) => !current);
          }}
        >
          {expanded ? 'Close' : 'Expand'}
        </button>
      </div>

      <div className="visual-subbar">
        <div className="visual-controls">
          {mode === 'slider' && (
            <>
              <span className="split-readout">{`Split: ${splitPercent}%`}</span>
              <div className="slider-presets" role="group" aria-label="Slider split presets">
                {SLIDER_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    className={`preset-button ${splitPercent === preset ? 'preset-button--active' : ''}`}
                    aria-pressed={splitPercent === preset}
                    onClick={() => update({ split: preset / 100 })}
                  >
                    {preset}%
                  </button>
                ))}
              </div>
            </>
          )}

          {mode === 'side-by-side' && (
            <button
              type="button"
              className={`toggle-button ${settings.highlight ? 'toggle-button--active' : ''}`}
              aria-pressed={settings.highlight}
              onClick={() => update({ highlight: !settings.highlight })}
            >
              Highlight diff
            </button>
          )}

          {mode === 'overlay' && (
            <>
              <div className="segmented-inline" role="group" aria-label="Overlay background">
                {(
                  [
                    ['head', 'On Head'],
                    ['base', 'On Base'],
                    ['mask', 'Mask only'],
                  ] as const
                ).map(([id, text]) => (
                  <button
                    key={id}
                    type="button"
                    className={`segment-inline-btn ${settings.overlayBackground === id ? 'segment-inline-btn--active' : ''}`}
                    aria-pressed={settings.overlayBackground === id}
                    onClick={() => update({ overlayBackground: id })}
                  >
                    {text}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className={`toggle-button ${settings.dim ? 'toggle-button--active' : ''}`}
                aria-pressed={settings.dim}
                disabled={settings.overlayBackground === 'mask'}
                onClick={() => update({ dim: !settings.dim })}
              >
                Dim
              </button>
              <button
                type="button"
                className={`toggle-button ${settings.grayscale ? 'toggle-button--active' : ''}`}
                aria-pressed={settings.grayscale}
                disabled={settings.overlayBackground === 'mask'}
                onClick={() => update({ grayscale: !settings.grayscale })}
              >
                Grayscale
              </button>
              <label className="opacity-control">
                <span>
                  {`Opacity: ${settings.overlayBackground === 'mask' ? 100 : overlayOpacity}%`}
                </span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={settings.overlayBackground === 'mask' ? 100 : overlayOpacity}
                  disabled={settings.overlayBackground === 'mask'}
                  aria-label="Diff mask opacity"
                  onChange={(event) => update({ overlayOpacity: Number(event.target.value) })}
                />
              </label>
            </>
          )}

          {mode === 'blink' && (
            <>
              <div className="segmented-inline" role="group" aria-label="Blink side">
                {(['base', 'head'] as const).map((side) => (
                  <button
                    key={side}
                    type="button"
                    className={`segment-inline-btn ${blinkSide === side ? 'segment-inline-btn--active' : ''}`}
                    aria-pressed={blinkSide === side}
                    onClick={() => setBlinkSide(side)}
                  >
                    {side === 'base' ? 'Show base' : 'Show head'}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className={`toggle-button ${settings.blinkAuto ? 'toggle-button--active' : ''}`}
                aria-pressed={settings.blinkAuto}
                onClick={() => update({ blinkAuto: !settings.blinkAuto })}
              >
                Auto
              </button>
              <span className="zoom-hint">Press B to flip</span>
            </>
          )}

          {mode === 'onion' && (
            <label className="opacity-control">
              <span>{`Head opacity: ${settings.onionOpacity}%`}</span>
              <input
                type="range"
                min={0}
                max={100}
                value={settings.onionOpacity}
                aria-label="Head opacity"
                onChange={(event) => update({ onionOpacity: Number(event.target.value) })}
              />
            </label>
          )}

          {(mode === 'overlay' || (mode === 'side-by-side' && settings.highlight)) && (
            <span className="diff-legend">
              <span className="diff-swatch" aria-hidden="true" />
              <span>Changed pixels</span>
              {hasDimensionChange && (
                <>
                  <span className="diff-swatch diff-swatch--padding" aria-hidden="true" />
                  <span>Size change</span>
                </>
              )}
            </span>
          )}
        </div>

        <div className="visual-stats">
          {overflowPx > 0 && <span className="overflow-badge">{`Overflow: +${overflowPx}px`}</span>}
          <span>{`Pixel diff: ${formatDiffPercent(screenshots.diffRatio)}`}</span>
          <span>{`Changed pixels: ${screenshots.diffPixels.toLocaleString()}`}</span>
          <span>{`Canvas: ${canvasWidth} x ${canvasHeight}`}</span>
          {screenshots.ignoredPixels !== undefined && screenshots.ignoredPixels > 0 && (
            <span title="Pixels covered by mask selectors are left out of the comparison.">
              {`Masked: ${screenshots.ignoredPixels.toLocaleString()} px`}
            </span>
          )}
        </div>
      </div>

      {hasDimensionChange && (
        <div
          className="dimension-summary-bar"
          role="group"
          aria-label="Dimension and overlap diff summary"
        >
          <span>{`Size: ${baseWidth}x${baseHeight} to ${headWidth}x${headHeight}`}</span>
          {screenshots.overlapDiffRatio !== undefined &&
            screenshots.overlapDiffPixels !== undefined && (
              <span>
                {`Overlap diff: ${formatDiffPercent(screenshots.overlapDiffRatio)} (${screenshots.overlapDiffPixels.toLocaleString()} px)`}
              </span>
            )}
          {screenshots.paddingDiffPixels !== undefined && (
            <span>
              {`Padding share: ${paddingSharePercent}% (${screenshots.paddingDiffPixels.toLocaleString()} px)`}
            </span>
          )}
        </div>
      )}

      {screenshots.summary ? (
        // One sentence from the comparison itself; the CLI and MCP output carry the same text.
        <p className="notice notice--info" role="note">
          {shift && <strong>Mostly a vertical shift. </strong>}
          {screenshots.summary}
        </p>
      ) : (
        shift && (
          <p className="notice notice--info" role="note">
            <strong>Mostly a vertical shift.</strong>
            {` Content from y=${shift.fromY}px moved ${shift.deltaY > 0 ? 'down' : 'up'} by ` +
              `${Math.abs(shift.deltaY)}px. Re-aligned, only ` +
              `${formatDiffPercent(shift.alignedDiffRatio)} of those ` +
              `${shift.comparedRows.toLocaleString()} rows differ ` +
              `(${shift.alignedDiffPixels.toLocaleString()} px).`}
          </p>
        )
      )}

      {screenshots.colorChanges && screenshots.colorChanges.length > 0 && (
        <ul className="color-changes" aria-label="Color changes from base to head">
          {screenshots.colorChanges.map(({ base, head, pixels }) => (
            <li key={base + head}>
              <span className="diff-swatch" style={{ backgroundColor: base }} aria-hidden="true" />
              <code>{base}</code> to{' '}
              <span className="diff-swatch" style={{ backgroundColor: head }} aria-hidden="true" />
              <code>{head}</code>
              {` (${pixels.toLocaleString()} px)`}
            </li>
          ))}
        </ul>
      )}

      {captureWarnings && captureWarnings.length > 0 && (
        <div className="notice notice--warn" role="note">
          <strong>{captureWarnings.length === 1 ? 'Capture warning' : 'Capture warnings'}</strong>
          <ul>
            {captureWarnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </div>
      )}

      <div ref={areaRef} className={`stage-area stage-area--${mode}`}>
        {stage}
        {regions.length > 0 && (
          <div className="minimap" aria-hidden="true">
            {regions.map((region, index) => (
              <button
                key={`${region.x}:${region.y}:${index}`}
                type="button"
                tabIndex={-1}
                // The map is a pointer shortcut; a click must not move focus into hidden content.
                onMouseDown={(event) => event.preventDefault()}
                className={`minimap-mark ${index === activeRegion ? 'minimap-mark--active' : ''}`}
                title={`Region ${index + 1}: ${region.pixels.toLocaleString()} px at (${region.x}, ${region.y})`}
                style={{
                  top: `${(region.y / canvasHeight) * 100}%`,
                  height: `max(3px, ${(region.height / canvasHeight) * 100}%)`,
                }}
                onClick={() => goToRegion(index)}
              />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
