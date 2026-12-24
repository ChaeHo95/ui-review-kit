import { quoteValue } from './quote-value.js';
import type { BuiltInViewportName, ViewportPreset } from './types.js';

export const VIEWPORT_PRESETS: Record<BuiltInViewportName, ViewportPreset> = {
  desktop: { name: 'desktop', width: 1440, height: 900 },
  mobile: { name: 'mobile', width: 375, height: 812 },
};

export const DEFAULT_VIEWPORTS: ViewportPreset[] = [
  VIEWPORT_PRESETS.desktop,
  VIEWPORT_PRESETS.mobile,
];

const MAX_VIEWPORT_DIMENSION = 10000;
const DIMENSION_ONLY_PATTERN = /^(\d+)x(\d+)$/i;
const NAMED_DIMENSION_PATTERN = /^([a-zA-Z0-9_-]+):(\d+)x(\d+)$/i;

function parseDimension(raw: string, label: string, spec: string): number {
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > MAX_VIEWPORT_DIMENSION) {
    throw new Error(
      `Invalid viewport ${label}${quoteValue(spec)}. Provide an integer between 1 and ${MAX_VIEWPORT_DIMENSION}.`,
    );
  }
  return parsed;
}

export function parseViewportSpec(raw: string): ViewportPreset {
  const trimmed = raw.trim();
  const lower = trimmed.toLowerCase();

  if (lower === 'desktop') {
    return VIEWPORT_PRESETS.desktop;
  }
  if (lower === 'mobile') {
    return VIEWPORT_PRESETS.mobile;
  }

  const dimMatch = DIMENSION_ONLY_PATTERN.exec(trimmed);
  if (dimMatch) {
    const width = parseDimension(dimMatch[1] ?? '', 'width', raw);
    const height = parseDimension(dimMatch[2] ?? '', 'height', raw);
    return { name: `${width}x${height}`, width, height };
  }

  const namedMatch = NAMED_DIMENSION_PATTERN.exec(trimmed);
  if (namedMatch) {
    const name = namedMatch[1] ?? '';
    const width = parseDimension(namedMatch[2] ?? '', 'width', raw);
    const height = parseDimension(namedMatch[3] ?? '', 'height', raw);
    return { name, width, height };
  }

  throw new Error(
    `Invalid viewport${quoteValue(raw)}. Use "desktop", "mobile", "<width>x<height>", or "<name>:<width>x<height>" (for example "1280x800" or "tablet:768x1024").`,
  );
}
