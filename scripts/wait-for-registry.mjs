import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const registry = 'https://registry.npmjs.org/ui-review-kit';

export async function waitForRegistry(
  version,
  { request = fetch, now = Date.now, pause = sleep, log = console.log } = {},
) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error('Expected an exact version.');
  const deadline = now() + 900000;
  async function ready(url, method) {
    const response = await request(url, {
      method,
      signal: AbortSignal.timeout(Math.max(1, Math.min(10000, deadline - now()))),
    });
    const { status } = response;
    if (status !== 200) {
      await response.body?.cancel();
      if ([404, 408, 429].includes(status) || status >= 500) return false;
      throw Error('Registry returned HTTP ' + status);
    }
    if (method === 'HEAD') return true;
    const metadata = await response.json();
    return metadata.versions?.[version]?.version === version;
  }
  while (now() < deadline) {
    try {
      if (
        (await ready(registry, 'GET')) &&
        now() < deadline &&
        (await ready(registry + '/-/ui-review-kit-' + version + '.tgz', 'HEAD'))
      ) {
        log('Registry has ui-review-kit@' + version + ' and its tarball.');
        return;
      }
    } catch (error) {
      if (!(error instanceof TypeError) && error.name !== 'TimeoutError') throw error;
    }
    const remaining = deadline - now();
    if (remaining <= 0) break;
    log(
      'Waiting for ui-review-kit@' +
        version +
        ' on npm. ' +
        Math.ceil(remaining / 1000) +
        ' seconds left.',
    );
    await pause(Math.min(30000, remaining));
  }
  throw Error(
    'ui-review-kit@' +
      version +
      ' was not available after 15 minutes. Check registry status and rerun verification only.',
  );
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) await waitForRegistry(process.argv[2]);
