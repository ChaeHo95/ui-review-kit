import { targetFolder } from './collect.js';

const LOCAL_HOSTS = ['localhost', '127.0.0.1', '0.0.0.0', '[::1]', '[::]'];

function escapePattern(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
}

function hostPattern(url: string): string[] {
  const { hostname, port } = new URL(url);
  const names = LOCAL_HOSTS.includes(hostname) ? LOCAL_HOSTS : [hostname];
  const suffix = port ? `:${port}` : '(?::(?:80|443))?';
  return hostname ? names.map((name) => escapePattern(name) + suffix) : [];
}

/**
 * Returns a function that removes the address of a site from a text: the host with its port and the
 * folder of a preview, such as "/pr-1". They differ between two equal builds. The address of
 * another server stays in the text, because it can be all that tells two findings apart. A site
 * can redirect to another host, so the address of the captured page counts as its own too.
 */
export function addressRemover(siteUrl: string, pageUrl = siteUrl): (text: string) => string {
  const hosts = [...new Set([siteUrl, pageUrl].flatMap(hostPattern))];
  const host = new RegExp(
    `(?:(?:(?:https?|wss?):)?//|(?<![\\w.-]))(?:${hosts.join('|')})(?![\\w-]|\\.\\w|:\\d)`,
    'gi',
  );
  const folder = targetFolder(siteUrl);
  const inFolder = new RegExp(`(?<![\\w./-])${escapePattern(folder)}(?=[/?#\\s)'"]|$)`, 'g');
  return (text) => {
    const withoutHost = text.replace(host, '');
    return folder ? withoutHost.replace(inFolder, '') : withoutHost;
  };
}
