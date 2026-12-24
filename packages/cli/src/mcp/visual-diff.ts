import { SAVED_IMAGE_TOOL } from './annotations.js';
import { readFileSync } from 'node:fs';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { PNG } from 'pngjs';
import { CliUsageError } from '../cli-args/types.js';
import {
  DIFF_LEGEND,
  composeDiffOverlay,
  cropPng,
  findMaskRegions,
  findSizeChangeRects,
  resolveCropRect,
} from '../visual-overlay.js';
import { DEFAULT_OUT_DIR, type McpToolContext } from './context.js';
import { toMcpErrorResult } from './errors.js';
import {
  readPngDimensions,
  readStoredDimensions,
  resolveVisualDiffImagePath,
  type StoredImageKind,
} from './image-path.js';
import { getVisualDiffInputSchema } from './schemas.js';

export function registerGetVisualDiff(server: McpServer, context: McpToolContext): void {
  const { cwd, deps } = context;

  server.registerTool(
    'get_visual_diff',
    {
      title: 'Get visual diff image',
      description:
        'Load a saved PNG screenshot (inspect, audit, base, head, diff, or a composed overlay) from <out>/images/ for a specific route and viewport so a multimodal agent can inspect the rendered UI directly. Use kind "overlay" to see where pixels changed, "region" with an index to zoom into one changed area at 1:1, and "region": "size" to zoom into the area a page gained or lost.',
      annotations: SAVED_IMAGE_TOOL,
      inputSchema: getVisualDiffInputSchema,
    },
    async (args, { requestId }) => {
      try {
        const stored = (kind: StoredImageKind) =>
          resolveVisualDiffImagePath({
            cwd,
            outDir: args.out ?? DEFAULT_OUT_DIR,
            route: args.route,
            viewport: args.viewport,
            kind,
          });

        const single = args.kind === 'inspect' || args.kind === 'audit';
        if (single && args.region !== undefined) {
          throw new CliUsageError(
            `"region" is only available for compare images, not "${args.kind}".`,
          );
        }

        const resolved = stored(args.kind === 'overlay' ? 'diff' : args.kind);
        let buffer: Buffer = readFileSync(resolved.filePath);
        let regions: ReturnType<typeof findMaskRegions> | undefined;
        let sizeChange: ReturnType<typeof findSizeChangeRects> | undefined;
        let crop: ReturnType<typeof resolveCropRect>;
        let composedFrom: string[] | undefined;

        if (args.kind === 'diff' && args.region === undefined) {
          // Region metadata is a convenience here, so an unreadable mask still returns the file.
          try {
            regions = findMaskRegions(PNG.sync.read(buffer));
          } catch {
            regions = undefined;
          }
        } else if (args.kind === 'overlay' || args.region !== undefined) {
          const diffPng = PNG.sync.read(
            args.kind === 'overlay' || args.kind === 'diff'
              ? buffer
              : readFileSync(stored('diff').filePath),
          );
          let image: PNG | undefined;

          if (args.kind === 'overlay') {
            const headPath = stored('head').filePath;
            const basePath = stored('base').filePath;
            const base = PNG.sync.read(readFileSync(basePath));
            const head = PNG.sync.read(readFileSync(headPath));
            const composed = composeDiffOverlay(base, head, diffPng);
            sizeChange = findSizeChangeRects(base, head);
            image = composed.png;
            regions = composed.regions;
            composedFrom = [headPath, resolved.filePath];
          } else {
            regions = findMaskRegions(diffPng);
            const baseSize =
              args.kind === 'base'
                ? readPngDimensions(buffer)
                : readStoredDimensions(stored('base').filePath);
            const headSize =
              args.kind === 'head'
                ? readPngDimensions(buffer)
                : readStoredDimensions(stored('head').filePath);
            sizeChange = baseSize && headSize ? findSizeChangeRects(baseSize, headSize) : [];
          }

          if (args.region !== undefined) {
            const region = args.region === 'size' ? sizeChange[0] : regions[args.region];
            if (!region) {
              throw new CliUsageError(
                args.region === 'size'
                  ? 'Base and head have the same size, so there is no size change to crop to.'
                  : regions.length === 0
                    ? `This check has no changed region to crop to.${sizeChange.length > 0 ? ' The page changed size: request "region": "size" to see that area.' : ''}`
                    : `Invalid "region" ${args.region}. This check has ${regions.length} changed region(s), indexed from 0.`,
              );
            }
            image ??= args.kind === 'diff' ? diffPng : PNG.sync.read(buffer);
            crop = resolveCropRect(region, image);
            if (!crop) {
              throw new CliUsageError(
                `Region ${args.region} lies outside the ${args.kind} screenshot (${image.width}x${image.height}). Request kind "overlay", which covers both screenshots.`,
              );
            }
            image = cropPng(image, crop);
          }

          if (image) {
            buffer = PNG.sync.write(image);
          }
        }

        const dimensions = readPngDimensions(buffer);
        const imageBlock = { type: 'image' as const, data: '', mimeType: 'image/png' as const };
        const result = {
          content: [
            imageBlock,
            {
              type: 'text' as const,
              text: JSON.stringify({
                ...(composedFrom ? { composedFrom } : { path: resolved.filePath }),
                route: resolved.normalizedRoute,
                viewport: resolved.viewport,
                kind: args.kind,
                bytes: buffer.length,
                ...(dimensions !== undefined ? dimensions : {}),
                ...(crop ? { crop } : {}),
                ...(regions ? { regions } : {}),
                ...(sizeChange && sizeChange.length > 0 ? { sizeChange } : {}),
                ...(args.kind === 'overlay' ? { legend: DIFF_LEGEND } : {}),
              }),
            },
          ],
        };
        if (deps.maxImageFrameBytes !== undefined) {
          // Base64 needs no JSON escapes. Count the envelope and newline before encoding.
          const frame = JSON.stringify({ jsonrpc: '2.0', id: requestId, result });
          const bytes = Buffer.byteLength(frame) + 4 * Math.ceil(buffer.length / 3) + 1;
          if (bytes > deps.maxImageFrameBytes) {
            const failure = {
              code: 'RUNTIME_ERROR',
              message:
                'The image response needs ' +
                bytes +
                ' bytes and exceeds the stdio limit of ' +
                deps.maxImageFrameBytes +
                ' bytes.',
              hint: single
                ? `Open the saved ${args.kind === 'audit' ? 'audit' : 'inspection'} PNG locally.`
                : 'Request a smaller region from visual.regions or open the saved report locally.',
            };
            return {
              isError: true,
              content: [{ type: 'text' as const, text: JSON.stringify(failure) }],
            };
          }
        }
        imageBlock.data = buffer.toString('base64');
        return result;
      } catch (error) {
        return toMcpErrorResult(error, 'get_visual_diff');
      }
    },
  );
}
