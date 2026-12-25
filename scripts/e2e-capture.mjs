// Real-browser checks for capture stability. Requires "pnpm run build" and Playwright Chromium.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { availableParallelism, tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const coreDir = path.join(repoRoot, 'packages/core');
const {
  captureRounds,
  discoverRoutes,
  collectPageSnapshot,
  compareScreenshots,
  launchReviewBrowser,
  runInspect,
  runReview,
} = await import(pathToFileURL(path.join(coreDir, 'dist/index.js')).href);
const { PNG } = createRequire(path.join(coreDir, 'package.json'))('pngjs');

const redSquare = new PNG({ width: 200, height: 200 });
for (let i = 0; i < redSquare.data.length; i += 4) {
  redSquare.data[i] = 255;
  redSquare.data[i + 3] = 255;
}
const redSquareBytes = PNG.sync.write(redSquare);

// Stops the page for good, as an endless loop does, but without load on the other checks.
const holdScript =
  '<script>function hold(){const request=new XMLHttpRequest();request.open("GET","/hold",false);request.send()}</script>';

const PAGES = {
  '/spa': `<main>App</main><script>
    const hash = location.hash;
    location.replace(hash === '#details' ? '#section' : hash.startsWith('#/admin')
      ? '#/admin/?tab=account' : '#/sign-in?next=private-destination');
  </script>`,
  // The query differs on every load, as a signed or cache-busting image address does.
  '/broken':
    '<body><img id="signed" width="10" height="10"><img id="inline" width="10" height="10">' +
    '<script>signed.src="/missing.png?signature="+Math.random()+"#part";' +
    'inline.src="data:image/png;base64,"+"A".repeat(400)</script></body>',
  // Pages often build addresses from the host of the request, which differs for base and head.
  '/own-address':
    '<body><img id="own" width="10" height="10"><img id="bare" width="10" height="10"><img id="other" width="10" height="10">' +
    '<script>own.src=location.origin.toUpperCase()+"/missing.png";bare.src="//"+location.host+"/missing.png";' +
    'other.src="http://127.0.0.1:9/missing.png";console.error("Lost "+location.host);' +
    'new WebSocket("ws://"+location.host+"/socket?id="+Math.random())</script></body>',
  // Two previews of one site in folders of one host. The site itself is at the root.
  '/': '<body><a href="/">Home</a> <a href="/?lang=en">English</a> <a href="/plain">Plain</a></body>',
  '/pr-1/': '<body style="margin:0"><h1>Shop</h1></body>',
  '/pr-1/index.html': '<body><a href="index.html">Home</a> <a href="pricing">Pricing</a></body>',
  '/pr-1/pricing': '<body><h1>Pricing</h1></body>',
  '/pr-2/':
    '<body style="margin:0;background:#036"><h1>Shop</h1><a href="pricing">Pricing</a> <a href="/plain">Site</a></body>',
  '/pr-2/index.html': '<body><a href="index.html">Home</a> <a href="pricing">Pricing</a></body>',
  '/pr-2/pricing': '<body><h1>Pricing</h1></body>',
  // Builds write the folder of a preview into the addresses of its files and requests.
  ...Object.fromEntries(
    ['/pr-1', '/pr-2'].map((folder) => [
      `${folder}/own`,
      `<body><img id="own" src="${folder}/missing.png" width="10" height="10"><script>console.error("No ${folder}/a.js");fetch("${folder}/api/users")</script></body>`,
    ]),
  ),
  '/dialogs':
    '<body><h1>Dialogs</h1><script>alert("notice");document.title=String(confirm("continue?"))</script></body>',
  '/opens':
    '<body><a id="tab" href="/text" target="_blank">tab</a><button id="win" onclick="window.open(\'/text\')">window</button></body>',
  '/denied':
    '<body><h1>App shell</h1><script>fetch("/api/denied");fetch("/api/denied?again");fetch("/api/forbidden")</script></body>',
  // A fixed dialog does not widen the document, so the page itself reports no overflow.
  '/wide-dialog':
    '<body style="margin:0"><p>Page</p><div role="dialog" aria-modal="true" style="position:fixed;inset:0;background:rgba(0,0,0,.4)">' +
    '<div id="sheet" style="position:fixed;top:40px;left:20px;width:600px;height:200px;background:#fff"><button id="close" style="position:absolute;right:8px">Close</button></div></div></body>',
  '/left-dialog':
    '<body style="margin:0"><p>Page</p><div role="dialog" id="shifted" style="position:fixed;top:40px;left:-80px;width:300px;height:200px;background:#fff"><button>Close</button></div></body>',
  '/tall-dialog':
    '<body style="margin:0"><p>Page</p><div role="dialog" aria-modal="true" id="tall" style="position:fixed;top:40px;left:20px;width:300px;height:1100px;overflow:visible;background:#fff"><button style="position:absolute;bottom:8px">Confirm</button></div></body>',
  // None of these hides a control: two closed panels wait off screen, one modal scrolls inside,
  // and one dialog sits in the page flow where the document scrolls to its end.
  '/quiet-dialogs':
    '<body style="margin:0"><p>Page</p>' +
    '<div role="dialog" style="position:fixed;top:0;left:-320px;width:320px;height:100px">closed drawer</div>' +
    '<div role="dialog" style="position:fixed;top:100%;left:0;width:300px;height:300px">closed sheet</div>' +
    '<div role="dialog" aria-modal="true" style="position:fixed;top:40px;left:20px;width:300px;background:#fff"><div style="max-height:80vh;overflow-y:auto"><div style="height:1400px">long content</div></div></div>' +
    '<div role="dialog" style="width:300px;height:1500px;background:#eee">in the page flow</div></body>',
  '/fit-dialog':
    '<body style="margin:0"><p>Page</p><dialog open style="position:fixed;top:40px;left:20px;width:300px;margin:0;padding:0">' +
    '<div style="overflow-x:auto"><table style="width:900px"><tr><td>wide table that scrolls inside</td></tr></table></div></dialog>' +
    '<div role="dialog" style="position:fixed;top:0;left:100%;width:320px;height:100px">closed drawer</div>' +
    '<div role="dialog" style="position:fixed;top:0;left:0;width:900px;height:100px;visibility:hidden">hidden</div></body>',
  '/tall': '<style>body{margin:0;height:13000px}</style><body>finite</body>',
  '/coverage': '<script>fetch("/unread")</script>',
  '/links': '<a href="/offline">unreachable</a>',

  '/scheme':
    '<body style="margin:0"><style>body{background:rgb(255,255,255)}@media (prefers-color-scheme: dark){body{background:rgb(0,0,128)}}</style>theme</body>',
  '/reveal':
    '<body style="margin:0"><div style="height:3000px">top</div><div id="late" style="height:200px"></div>' +
    '<script>addEventListener("scroll",()=>{if(scrollY>1000)document.getElementById("late").style.background="rgb(255,0,0)"})</script></body>',
  // A number counts up for 1.5 seconds. Then a placeholder becomes wide content with a masked part.
  '/settles':
    '<body style="margin:0;background:#fff"><h1 id="n" style="margin:0;height:60px">0</h1><div id="k" style="height:100px;background:#eee"></div>' +
    '<script>const n=document.getElementById("n"),k=document.getElementById("k"),start=performance.now();requestAnimationFrame(function tick(now){const part=Math.min(1,(now-start)/1500);n.textContent=Math.round(12345*part);if(part<1)requestAnimationFrame(tick);' +
    'else k.outerHTML=\'<div id="wide" style="width:1600px;height:300px;background:#036"></div><img loading="lazy" style="position:absolute;top:4000px;left:0" src="/red.png"><div class="ad" style="width:100px;height:50px;background:#0a0"></div>\'})</script></body>',
  // Something moves in the first round of captures. Later the page logs an error, sends a request
  // and loses its note.
  '/late':
    '<body style="margin:0"><h1>Shop</h1><div id="widget" style="height:120px;background:#eee"></div><p id="note" style="background:#036">Your cart is saved.</p>' +
    '<script>addEventListener("load",()=>{setTimeout(()=>{widget.style.background="#fc0"},750);setTimeout(()=>{note.remove();console.error("Chat could not connect");fetch("/late-data")},3500)})</script></body>',
  '/late-data': '{}',
  '/plain': '<body style="margin:0;background:#fff"></body>',
  '/turns-blue':
    '<body style="margin:0;background:#fff"><script>addEventListener("load",()=>setTimeout(()=>{document.body.style.background="rgb(0, 51, 102)"},1500))</script></body>',
  // Use 256 distinct frames so two captures cannot land on the same alternating color.
  '/canvas':
    '<body style="margin:0"><canvas id="c" width="200" height="200" style="margin:100px"></canvas>' +
    '<script>const g=document.getElementById("c").getContext("2d");let n=0;setInterval(()=>{n+=1;g.fillStyle="rgb("+((n*37)%256)+",0,255)";g.fillRect(0,0,200,200)},40)</script></body>',
  '/csp': '<body><h1>Strict CSP</h1></body>',
  '/transition':
    '<style>#box{width:300px;height:300px;background:#000;opacity:0;transition:opacity 4s linear}#box.on{opacity:1}</style>' +
    '<body style="margin:0"><div id="box"></div><script>requestAnimationFrame(()=>requestAnimationFrame(()=>document.getElementById("box").classList.add("on")))</script></body>',
  '/lazy':
    '<body style="margin:0"><div style="height:8000px">top</div><img loading="lazy" decoding="async" width="200" height="200" src="/slow.png"><div style="height:200px"></div></body>',
  '/mask-base':
    '<body style="margin:0"><div style="height:200px;background:#eee">same</div></body>',
  '/mask-head':
    '<body style="margin:0"><div style="height:200px;background:#eee">same</div><div class="ad" style="position:absolute;top:20px;left:20px;width:100px;height:50px;background:#0a0"></div></body>',
  '/inner':
    '<style>html,body{height:100%;margin:0;overflow:hidden}#app{height:100%;overflow:auto}</style><body><div id="app"><div style="height:4000px">inner</div></div></body>',
  '/text':
    '<body style="margin:0;font:16px/1.5 sans-serif"><p style="margin:20px;width:600px">' +
    'The quick brown fox jumps over the lazy dog. '.repeat(40) +
    '</p></body>',
  '/text-shifted':
    '<body style="margin:0;font:16px/1.5 sans-serif"><p style="margin:20px 20px 20px 21px;width:600px">' +
    'The quick brown fox jumps over the lazy dog. '.repeat(40) +
    '</p></body>',
  // The step is too small for any single pixel to count, but it covers a whole area.
  '/tint-base':
    '<style>body{margin:0;background:#fff}i{display:block;margin:40px;width:300px;height:200px;border:1px solid #e5e7eb;background:#2563eb}</style><body><i></i></body>',
  '/tint-head':
    '<style>body{margin:0;background:#fafafa}i{display:block;margin:40px;width:300px;height:200px;border:1px solid #d1d5db;background:#1d4ed8}</style><body><i></i></body>',
  '/frame-inner':
    '<body style="margin:0;background:#fff"><div class="ad" style="margin:20px;width:100px;height:50px;background:#0a0"></div></body>',
  '/frame':
    '<body style="margin:0"><div style="height:200px">top</div><iframe src="/frame-inner" style="margin-left:100px;border:0;width:400px;height:200px"></iframe></body>',
  '/video':
    '<body style="margin:0"><video autoplay loop muted playsinline src="/clip.webm" style="display:block;width:320px;height:320px"></video></body>',
  '/busy': `<body><p>busy</p>${holdScript}<script>setTimeout(hold,300)</script></body>`,
  // Answers at first and hangs as soon as the capture adds its style.
  '/busy-on-style': `<body><p>busy</p>${holdScript}<script>new MutationObserver((changes)=>{for(const {addedNodes} of changes)for(const node of addedNodes)if(node.nodeName==="STYLE")hold();}).observe(document,{childList:true,subtree:true})</script></body>`,
  '/busy-on-key': `<body><p>busy</p>${holdScript}<script>addEventListener("keydown",hold)</script></body>`,
  '/busy-links': '<body><a href="/busy">busy</a><a href="/after-busy">after</a></body>',
  '/after-busy': `<body>${holdScript}<a href="/found-after-busy">more</a></body>`,
  '/found-after-busy': '<body>found</body>',
  '/font':
    '<style>@font-face{font-family:Hang;src:url(/hang.woff2)}body{font-family:Hang,sans-serif}</style><body><p>text in a font that never loads</p></body>',
  '/drawer':
    '<style>html,body{height:100%;margin:0;overflow:hidden}#drawer{position:fixed;inset:0;overflow:auto;visibility:hidden}#side{position:fixed;top:0;bottom:0;left:0;width:60%;overflow:auto;transform:translateX(-100%)}</style>' +
    '<body><p>short page</p><div id="drawer"><div style="height:4000px">hidden</div></div><div id="side"><div style="height:4000px">off screen</div></div></body>',
  '/fixed':
    '<style>body{margin:0}header{position:fixed;top:0;left:0;right:0;height:50px;background:#00f}.hero{height:100vh;background:#fff}.rest{height:2000px;background:#0f0}</style>' +
    '<body><header></header><div class="hero"></div><div class="rest"></div></body>',
};

// A 1.3 second, 64x64 VP8 clip that shows a new flat color every 100 ms, starting with red.
const videoClipBytes = Buffer.from(
  'GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQRChYECGFOAZwEAAAAAAAWfEU2bdLlNu4tTq4QVSalmU6yBbk27i1OrhBZUrmtTrIGTTbuLU6uEH0O2dVOsgdRNu4xTq4QcU7trU6yCBY3srgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmoCrXsYMPQkBEiYREolzNTYCGQ2hyb21lV0GGQ2hyb21lFlSua7yuuteBAXPFh7WwqbxGxYODgQFV7oEBhoVWX1ZQOOCdsIFAuoFAU8CBAVWwkFWxgQFVuYECVbqBDVW7gQEfQ7Z1AQAAAAAABK3ngQCg76G+gQAAAFADAJ0BKkAAQAADBwiFhYiZhIgRAgJ1qgIGxkowFWRB7sxOAP7zpP/WpkY+jF/97Bf+7Bf+7Bf62AB1oaymqu6BAaWl8AIAnQEqQABAAAkHCIWFiJmEiDCCAAZwPEJgCrIg9zAA/u6IgKDPoa6BAGIAMQIADBCIABgAGdf0DAAQoYArVAD+86T/1qZGPoxf/ewX/uwX/uwX+tgAdaGZppfugQGlktEBACQRcAAYABhYL/QACI6AAPuBAKDUobOBAMYAcQIADBBoABgHSAgbufMNAA6rAYApgP7yiH/998Pe+HvfD/OL/8c2+ObfHNv+NXB1oZmml+6BAaWS0QEAJBEcABgAGFgv9AAIjoAA+4FioM+hroEBKQAxAgAMEFAAGAAZ1/QMABChgCtUAP78y+X/0+r9Pq/T6v/T6vXWLCpYdWB1oZmml+6BAaWS0QEAJBD4ABgAGFgv9AAIjoAA+4HGoNGhr4EBjwAxAgAMEDwAGAAZ1/QMAA2FbBf/AP790GP/7qK/dRX7qK/91FeRMSPSSEAAdaGZppfugQGlktEBACQQ3AAYABhYL/QACI6AAPuCASmg1KGygQHyAHECAAwQLAAYBzgIHIJyzUASEAK1XgD++ld3/7PJiXRMP+zy//31So0SC//vmwB1oZmml+6BAaWS0QEAJBCsABgAGFgv9AAIjoAA+4IBj6DaobiBAlYAcQIADBAgABgMUUqS25RwDcoW7993AP7+Ck//9QVV/QVV/QZ+ql//2EljiaO3/2BoILEaIHWhmaaX7oEBpZLRAQAkEIgAGAAYWC/0AAiOgAD7ggHyoMChnoECuQAxAgAMEBQAGAAZ1/QMAAEsBgCmAP7/rf6AAHWhmaaX7oEBpZLRAQAkEMwUYABhYL/QACI6AAD7ggJWoMChnoEDHgAxAgAMEA0QAMAAzr+gYAAJYDAFMP7/uoMAAHWhmaaX7oEBpZLRAQAkEHAAGAAYWC/0AAiOgAD7ggK5oNWhs4EDgQBRAgAMEAkgAMAAzr+gYACFDAFaoAD+/uu8v/5T2OK+j/yn7//ye7PGlNEv/ycAAHWhmaaX7oEBpZLRAQAkEFgAGAAYWC/0AAiOgAD7ggMeoNmht4ED5gBRAgAMEAkgAMAA5r+gYAEq05A9KUD+/h/i//6PIcawlg//o8j//34bUUEhkf/fcZlffuB1oZmml+6BAaWS0QEAJBBEABgAGFgv9AAIjoAA+4IDgaDVobOBBEoAUQIADBAJIADAAM6/oGAAhQwBWqAA/v+neT//8nuzxpTRL/8nu//zr5rqOLqb1EB1oZmml+6BAaWS0QEAJBAwABgAGFgv9AAIjoAA+4ID5qDVobOBBK4AUQIADBAJIADAAM6/oGAAbCtgv/gA/v+lr9//5Wxn9in/X/5Wx//mZweXIeXnXoB1oZmml+6BAaWS0QEAJBAkABgAGFgv9AAIjoAA+4IESqDWobSBBRIAUQIADBAJIADAAM6/oGAAhQwBWqAA/v42Jf/+iJWccF3//0RL//72vIwiFf//vWgAdaGZppfugQGlktEBACQQFAAYABhYL/QACI6AAPuCBK4cU7trjbuLs4EAt4b3gQHxgdQ=',
  'base64',
);

// Built from parts so that no address with a sign-in appears as text in the repository.
const TEST_PASSWORD = ['basic', 'test', 'value'].join('-');
const TEST_LOGIN = 'member:' + TEST_PASSWORD;

let answerPartner;

function startServer(variant) {
  const server = createServer((request, response) => {
    const pathname = (request.url ?? '/').split('?')[0];

    if (pathname === '/pair') {
      // Tells whether the other side asked for the page while this request was open.
      const answer = (text) => {
        response.writeHead(200, { 'content-type': 'text/html' });
        response.end(`<!doctype html><main>Pair</main><script>console.error('${text}')</script>`);
      };
      if (answerPartner) {
        answerPartner('together');
        answer('together');
        return;
      }
      const alone = setTimeout(() => answerPartner('alone'), 1000);
      answerPartner = (text) => {
        clearTimeout(alone);
        answerPartner = undefined;
        answer(text);
      };
      return;
    }

    // One of the two servers needs four seconds longer for this page.
    if (request.url === '/late?' + variant) {
      setTimeout(() => {
        response.writeHead(200, { 'content-type': 'text/html' });
        response.end(`<!doctype html><html>${PAGES['/late']}</html>`);
      }, 4000);
      return;
    }

    if (pathname.endsWith('/api/users')) {
      response.writeHead(pathname.startsWith('/pr-2/') ? 503 : 200, {
        'content-type': 'application/json',
      });
      response.end('{"users":[]}');
      return;
    }

    if (pathname === '/access') {
      const final = request.url === '/access?next';
      const restore = request.headers['x-test-view'] === 'restore';
      response.writeHead(final === restore ? 200 : 403, { 'content-type': 'text/html' });
      response.end(
        final
          ? '<main id="result">Result</main><iframe src="/signed-out"></iframe>'
          : '<a href="?next">Continue</a>',
      );
      return;
    }

    if (pathname === '/workspace') {
      const role = request.headers['x-test-view'];
      if (role === 'member' || role === 'admin') {
        response.writeHead(role === 'admin' ? 200 : 403, { 'content-type': 'text/html' });
        response.end(role === 'admin' ? '<main>Dashboard</main>' : '<main>Access denied</main>');
      } else {
        response.writeHead(302, { location: '/sign-in?return=private-destination' });
        response.end();
      }
      return;
    }
    if (
      pathname === '/sign-in' ||
      pathname === '/signed-out' ||
      pathname === '/docs' ||
      pathname === '/docs/'
    ) {
      if (pathname === '/docs') response.writeHead(301, { location: '/docs/' });
      else
        response.writeHead(pathname === '/signed-out' ? 401 : 200, { 'content-type': 'text/html' });
      response.end('<main>Sign in</main>');
      return;
    }
    if (pathname === '/basic' || pathname === '/basic-data') {
      const expected = 'Basic ' + Buffer.from(TEST_LOGIN).toString('base64');
      if (request.headers.authorization !== expected) {
        response.writeHead(401, { 'www-authenticate': 'Basic realm="test"' });
        response.end();
        return;
      }
      response.writeHead(200, {
        'content-type': pathname === '/basic' ? 'text/html' : 'application/json',
      });
      response.end(
        pathname === '/basic'
          ? '<!doctype html><main>Member</main><a href="/basic-next">next</a><script>fetch("/basic-data")</script>'
          : '{"ok":true}',
      );
      return;
    }
    if (pathname === '/api/denied' || pathname === '/api/forbidden') {
      response.writeHead(pathname === '/api/denied' ? 401 : 403, {
        'content-type': 'application/json',
      });
      response.end('{"error":"denied"}');
      return;
    }
    if (pathname === '/unread') {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.write('{');
      return;
    }
    if (pathname === '/offline') {
      request.socket.destroy();
      return;
    }
    if (pathname === '/slow.png' || pathname === '/red.png') {
      setTimeout(
        () => {
          response.writeHead(200, { 'content-type': 'image/png' });
          response.end(redSquareBytes);
        },
        pathname === '/slow.png' ? 1200 : 0,
      );
      return;
    }
    if (pathname === '/clip.webm') {
      response.writeHead(200, { 'content-type': 'video/webm' });
      response.end(videoClipBytes);
      return;
    }
    // Never answers: a font request that stays pending, and the request that holds a page.
    if (pathname === '/hang.woff2' || pathname === '/hold') return;
    const body = PAGES[`${pathname}-${variant}`] ?? PAGES[pathname];
    if (body === undefined) {
      response.writeHead(404);
      response.end('not found');
      return;
    }
    const headers = { 'content-type': 'text/html' };
    if (pathname === '/csp') {
      headers['content-security-policy'] = "default-src 'self'; style-src 'self'";
    }
    response.writeHead(200, headers);
    response.end(`<!doctype html><html>${body}</html>`);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, origin: `http://127.0.0.1:${server.address().port}` });
    });
  });
}

const { server, origin } = await startServer('base');
const { server: headServer, origin: headOrigin } = await startServer('head');
const viewport = { name: 'desktop', width: 1440, height: 900 };

function pixelAt(buffer, x, y) {
  const png = PNG.sync.read(buffer);
  const offset = (y * png.width + x) * 4;
  return { width: png.width, height: png.height, rgb: [...png.data.subarray(offset, offset + 3)] };
}

/** A browser that runs an action before each capture, as if the page had done it on its own. */
const beforeCaptures = (browser, act) => ({
  newContext: async (settings) => {
    const context = await browser.newContext(settings);
    context.on('page', (page) => {
      const screenshot = page.screenshot.bind(page);
      let count = 0;
      page.screenshot = async (options) => {
        count += 1;
        await act(page, count);
        return screenshot(options);
      };
    });
    return context;
  },
});

// The checks mostly wait for pages, so several parts run at the same time, the slowest first. Each
// part has a browser of its own.
const concurrency = availableParallelism() >= 8 ? 5 : 3;

test('captures pages in a stable and complete state', { concurrency }, async (t) => {
  t.after(() => {
    server.close();
    headServer.close();
  });
  const parts = [];
  const part = (name, check) =>
    parts.push(
      t.test(name, async () => {
        const browser = await launchReviewBrowser();
        try {
          await check(browser);
        } finally {
          await browser.close();
        }
      }),
    );

  part('an unresponsive page', async (browser) => {
    // A page whose main thread never yields fails with an error that names it.
    const names = (path) => (error) =>
      error.message ===
      `Failed to capture ${origin}${path}: the page did not respond within 10000 ms.`;
    // The limit of Playwright misses a page that stops at certain moments of a capture.
    const hangsAt = (capture) =>
      beforeCaptures(browser, (page, count) => {
        if (count !== capture) return;
        void page.evaluate(() => globalThis.hold()).catch(() => undefined);
        return new Promise(() => undefined);
      });
    // A page that hangs after its first capture keeps that one, with a warning.
    const later = async () => {
      const { captureWarnings } = await collectPageSnapshot(
        hangsAt(2),
        `${origin}/after-busy`,
        viewport,
        1000,
        { steps: [{ action: 'visible', selector: 'a' }] },
      );
      assert.deepEqual(
        captureWarnings.map((warning) => warning.split('.')[0]),
        ['The final visible step could not be confirmed after capture', 'A repeat capture failed'],
      );
    };
    // The crawl reports the page and goes on with the next one.
    const crawl = async () => {
      const incomplete = [];
      const routes = await discoverRoutes(origin, {
        browser,
        seedRoutes: ['/busy-links'],
        timeoutMs: 2000,
        onIncomplete: (route) => incomplete.push(route),
      });
      assert.deepEqual(
        [routes, incomplete],
        [['/busy-links', '/busy', '/after-busy', '/found-after-busy'], ['/busy']],
      );
    };
    await Promise.all([
      assert.rejects(
        collectPageSnapshot(browser, `${origin}/busy`, viewport, 1000),
        names('/busy'),
      ),
      assert.rejects(
        collectPageSnapshot(browser, `${origin}/busy-on-style`, viewport, 1000),
        names('/busy-on-style'),
      ),
      assert.rejects(
        collectPageSnapshot(browser, `${origin}/busy-on-key`, viewport, 1000, {
          steps: [{ action: 'press', key: 'Tab' }],
        }),
        (error) => error.failure?.reason === 'TIMEOUT' && error.failure.action === 'press',
      ),
      assert.rejects(
        collectPageSnapshot(hangsAt(1), `${origin}/after-busy`, viewport, 1000),
        names('/after-busy'),
      ),
      later(),
      crawl(),
    ]);
  });

  part('a pending font', async (browser) => {
    // A font request that never completes fails within the navigation timeout and names the page.
    const fontStart = Date.now();
    await assert.rejects(collectPageSnapshot(browser, `${origin}/font`, viewport, 4000), (error) =>
      error.message.startsWith(`Failed to capture ${origin}/font:`),
    );
    assert.ok(Date.now() - fontStart < 15000, `font timeout took ${Date.now() - fontStart}ms`);
  });

  part('both sides at once and faint color steps', async () => {
    // Base and head load at the same time, so a clock on the page shows the same time on both.
    // Steps can change data that both sides share, so they run on one side after the other.
    for (const [options, expected] of [
      [{}, 'together'],
      [{ concurrency: 1 }, 'alone'],
      [{ steps: [{ action: 'visible', selector: 'main' }] }, 'alone'],
    ]) {
      const { results } = await runReview({
        baseUrl: origin,
        headUrl: headOrigin,
        routes: ['/pair'],
        viewports: [viewport],
        ...options,
      });
      assert.deepEqual(
        [...results[0].newConsoleIssues, ...results[0].existingConsoleIssues].map(
          (issue) => issue.message,
        ),
        [expected],
        JSON.stringify(options),
      );
    }

    // A design token that moves by one step changes no pixel enough to count on its own.
    const tint = await runReview({
      baseUrl: origin,
      headUrl: headOrigin,
      routes: ['/tint'],
      viewports: [viewport],
    });
    const tinted = tint.results[0].screenshots;
    assert.equal(tint.summary.visualChanges, 1);
    assert.deepEqual(tinted.changeReasons, ['ratio', 'region']);
    assert.deepEqual(tinted.colorChanges, [
      { base: '#ffffff', head: '#fafafa', pixels: 1440 * 900 - 302 * 202 },
      { base: '#2563eb', head: '#1d4ed8', pixels: 300 * 200 },
      { base: '#e5e7eb', head: '#d1d5db', pixels: 302 * 202 - 300 * 200 },
    ]);
    assert.equal(tinted.diffPixels, 1440 * 900);
    assert.match(tinted.summary, /Main color change: #ffffff to #fafafa \(1,234,996 px\)\./);
  });

  part('sign-in redirects', async (browser) => {
    // Matching sign-in screens can pass the visual policy while the requested page was never seen.
    const guest = await runReview({
      baseUrl: origin,
      headUrl: headOrigin,
      routes: ['/workspace'],
      viewports: [viewport],
    });
    assert.equal(guest.summary.visualChanges, 0);
    assert.equal(guest.summary.status, 'pass');
    assert.match(guest.results[0].captureWarnings?.join(' ') ?? '', /different origin or path/);
    assert.ok(!JSON.stringify(guest).includes('private-destination'));
    for (const hash of ['#/workspace', '#!/workspace', '#details', '#/admin?tab=settings']) {
      const snapshot = await collectPageSnapshot(browser, origin + '/spa' + hash, viewport, 8000);
      const warnings = snapshot.captureWarnings.join(' ');
      assert.equal(warnings.includes('hash route'), hash.endsWith('workspace'), hash);
      assert.doesNotMatch(warnings, /sign-in\?|private-destination/);
    }
  });

  part('role-specific views, 401 and 403', async (browser) => {
    const asRole = (role) =>
      collectPageSnapshot(browser, origin + '/workspace', viewport, 8000, {
        headers: { 'x-test-view': role },
      });
    const member = await asRole('member');
    assert.match(member.captureWarnings.join(' '), /HTTP 403/);
    const admin = await asRole('admin');
    assert.deepEqual(admin.captureWarnings, []);
    assert.ok(compareScreenshots(member.screenshot, admin.screenshot).diffPixels > 0);
    const changeAccess = (role) =>
      collectPageSnapshot(browser, origin + '/access', viewport, 8000, {
        headers: { 'x-test-view': role },
        steps: [
          { action: 'click', selector: 'a' },
          { action: 'visible', selector: '#result' },
        ],
      });
    const denied = await changeAccess('deny');
    const restored = await changeAccess('restore');
    assert.deepEqual(
      [denied, restored].map(
        (snapshot) => snapshot.captureWarnings.join(' ').match(/HTTP \d+/g) ?? [],
      ),
      [['HTTP 403'], []],
    );
    const signedOut = await collectPageSnapshot(browser, origin + '/signed-out', viewport, 8000);
    assert.match(signedOut.captureWarnings.join(' '), /HTTP 401/);
    const docs = await collectPageSnapshot(browser, origin + '/docs', viewport, 8000);
    assert.deepEqual(docs.captureWarnings, []);
  });

  part('masks on one side, in a frame and with an invalid selector', async (browser) => {
    // A masked element that exists only in head does not create a diff.
    const maskOptions = { mask: ['.ad'] };
    const maskBase = await collectPageSnapshot(
      browser,
      `${origin}/mask-base`,
      viewport,
      15000,
      maskOptions,
    );
    const maskHead = await collectPageSnapshot(
      browser,
      `${origin}/mask-head`,
      viewport,
      15000,
      maskOptions,
    );
    assert.deepEqual(maskBase.maskRects, []);
    assert.deepEqual(maskHead.maskRects, [{ x: 20, y: 20, width: 100, height: 50 }]);
    assert.deepEqual(pixelAt(maskHead.screenshot, 60, 40).rgb, [128, 128, 128]);
    const unmasked = compareScreenshots(maskBase.screenshot, maskHead.screenshot);
    assert.equal(unmasked.diffPixels, 5000);
    const masked = compareScreenshots(maskBase.screenshot, maskHead.screenshot, {
      ignoreRects: [...maskBase.maskRects, ...maskHead.maskRects],
    });
    assert.equal(masked.diffPixels, 0);
    assert.equal(masked.ignoredPixels, 5000);

    // The mask is a palette image. The browser must show its three kinds of pixels.
    const small = new PNG({ width: 21, height: 20 });
    small.data.fill(255);
    const taller = new PNG({ width: 21, height: 30 });
    taller.data.fill(255);
    taller.data.fill(0, 0, 4);
    taller.data[3] = 255;
    const maskPage = await browser.newPage();
    const shown = await maskPage.evaluate(
      async (src) => {
        const image = new globalThis.Image();
        image.src = src;
        await image.decode();
        const canvas = new globalThis.OffscreenCanvas(image.naturalWidth, image.naturalHeight);
        const context = canvas.getContext('2d');
        context.drawImage(image, 0, 0);
        const at = (x, y) => [...context.getImageData(x, y, 1, 1).data];
        return [canvas.width, canvas.height, at(0, 0), at(20, 19), at(20, 29)];
      },
      compareScreenshots(PNG.sync.write(small), PNG.sync.write(taller)).diffDataUrl,
    );
    await maskPage.close();
    assert.deepEqual(shown.slice(0, 4), [21, 30, [236, 72, 153, 255], [0, 0, 0, 0]]);
    // The canvas rounds the color of a translucent pixel.
    assert.equal(shown[4][3], 96);
    [245, 158, 11].forEach((value, i) => assert.ok(Math.abs(shown[4][i] - value) <= 2, shown[4]));

    // The same case end to end through runReview, plus the strict CSP route.
    const review = await runReview({
      baseUrl: origin,
      headUrl: headOrigin,
      routes: ['/mask', '/csp'],
      viewports: [viewport],
      mask: ['.ad'],
    });
    assert.equal(review.summary.status, 'pass');
    assert.equal(review.summary.visualChanges, 0);
    assert.equal(review.results[0].screenshots.diffPixels, 0);
    assert.equal(review.results[0].screenshots.ignoredPixels, 5000);
    assert.equal(review.results[0].screenshots.changed, false);
    assert.equal(review.visualMinRegionPixels, 100);

    await assert.rejects(
      collectPageSnapshot(browser, `${origin}/mask-base`, viewport, 15000, { mask: ['div[[['] }),
      /Invalid mask selector "div\[\[\["/,
    );

    // A mask inside an iframe is ignored at the position where it is painted.
    const frame = await collectPageSnapshot(browser, `${origin}/frame`, viewport, 15000, {
      mask: ['iframe >> internal:control=enter-frame >> .ad'],
    });
    assert.deepEqual(frame.maskRects, [{ x: 120, y: 220, width: 100, height: 50 }]);
    assert.deepEqual(pixelAt(frame.screenshot, 170, 245).rgb, [128, 128, 128]);
  });

  part('open dialogs', async (browser) => {
    // An open dialog wider than the screen hides its own controls, and is a layout issue.
    const phone = { name: 'mobile', width: 375, height: 812 };
    const wideDialog = await collectPageSnapshot(browser, `${origin}/wide-dialog`, phone, 15000);
    assert.deepEqual(wideDialog.layoutIssues, [
      {
        type: 'horizontal-overflow',
        selector: 'div#sheet',
        detail: 'Dialog content right edge (620px) exceeds viewport width (375px)',
      },
    ]);
    assert.deepEqual(
      (await collectPageSnapshot(browser, `${origin}/wide-dialog`, viewport, 15000)).layoutIssues,
      [],
    );
    assert.deepEqual(
      (await collectPageSnapshot(browser, `${origin}/fit-dialog`, phone, 15000)).layoutIssues,
      [],
    );

    // A dialog pushed past the left edge is a layout issue. A fixed dialog cut off below the
    // screen with no way to scroll is a capture warning, because the report has no type for it.
    const leftDialog = await collectPageSnapshot(browser, `${origin}/left-dialog`, phone, 15000);
    assert.deepEqual(leftDialog.layoutIssues, [
      {
        type: 'horizontal-overflow',
        selector: 'div#shifted',
        detail: 'Dialog content left edge (-80px) is outside the viewport width (375px)',
      },
    ]);
    const tallDialog = await collectPageSnapshot(browser, `${origin}/tall-dialog`, phone, 15000);
    assert.deepEqual(tallDialog.layoutIssues, []);
    assert.deepEqual(tallDialog.captureWarnings, [
      'An open dialog (div#tall) extends 328px below the viewport and cannot be scrolled. Controls at its bottom may be out of reach.',
    ]);
    const quiet = await collectPageSnapshot(browser, `${origin}/quiet-dialogs`, phone, 15000);
    assert.deepEqual(quiet.layoutIssues, []);
    assert.deepEqual(quiet.captureWarnings, []);
    for (const route of ['/fit-dialog', '/wide-dialog']) {
      const snapshot = await collectPageSnapshot(browser, origin + route, phone, 15000);
      assert.deepEqual(snapshot.captureWarnings, []);
    }
  });

  part('a page longer than the walk limit', async (browser) => {
    // A finite page can exceed the walk limit without adding content.
    const longPage = await collectPageSnapshot(
      browser,
      origin + '/tall',
      { name: 'mobile', width: 320, height: 200 },
      20000,
      { scrollPage: true },
    );
    assert.ok(longPage.captureWarnings.some((w) => w.includes('60 screens')));
    assert.ok(
      !longPage.captureWarnings.some((w) => w.includes('kept growing')),
      longPage.captureWarnings.join(' '),
    );
  });

  part('unread responses, a failed repeat capture and unreachable routes', async (browser) => {
    const coverage = await collectPageSnapshot(browser, origin + '/coverage', viewport, 8000);
    const failedSecond = beforeCaptures(browser, (_page, count) => {
      if (count === 2) throw new Error('second failed');
    });
    const partial = await collectPageSnapshot(failedSecond, origin + '/fixed', viewport, 8000);
    const incomplete = [];
    await discoverRoutes(origin, {
      browser,
      seedRoutes: ['/links'],
      onIncomplete: (route) => incomplete.push(route),
    });
    assert.deepEqual(
      [
        coverage.captureWarnings.some((w) => w.includes('JSON')),
        partial.captureWarnings.some((w) => w.includes('repeat capture failed')),
        incomplete,
      ],
      [true, true, ['/offline']],
    );
    assert.ok(partial.screenshot.length > 0);
  });

  part('pages that come to rest', async (browser) => {
    // A page that comes to rest is compared in its final state, without a warning. Layout findings
    // and masks belong to that state too.
    const settled = await runReview({
      baseUrl: origin,
      headUrl: headOrigin,
      routes: ['/settles'],
      viewports: [viewport],
      mask: ['.ad'],
    });
    const settledCheck = settled.results[0];
    assert.equal(settledCheck.captureWarnings, undefined);
    assert.equal(settledCheck.screenshots.diffPixels, 0);
    assert.equal(settledCheck.screenshots.ignoredPixels, 5000);
    assert.deepEqual(
      settledCheck.existingLayoutIssues.map((issue) => issue.selector),
      ['div#wide'],
    );
    const settledShot = Buffer.from(settledCheck.screenshots.headDataUrl.split(',')[1], 'base64');
    assert.deepEqual(pixelAt(settledShot, 700, 250).rgb, [0, 51, 102]);
    assert.deepEqual(pixelAt(settledShot, 100, 4100).rgb, [255, 0, 0]);

    const colorOf = async (route, act, options) => {
      const acting = beforeCaptures(browser, act);
      const url = `${origin}${route}`;
      const snapshot = await collectPageSnapshot(acting, url, viewport, 15000, options);
      assert.deepEqual(snapshot.captureWarnings, []);
      return pixelAt(snapshot.screenshot, 10, 10).rgb;
    };
    // Alone, a page stops at the first capture that equals the one before and misses a later change.
    const turnBlue = async (page, count) => {
      if (count === 3) await page.evaluate("document.body.style.background = 'rgb(0, 51, 102)'");
    };
    assert.deepEqual(await colorOf('/plain', turnBlue, {}), [255, 255, 255]);
    // Both sides turn blue 1.5 seconds after they loaded, and the second capture of base lasts
    // until then. Head has two equal captures before that and goes on until it is blue as well. The
    // change has to follow the clock of the page. On a busy computer one side can load later, and
    // captures of the same number then show different times.
    const waitForBlue = async (page, count) => {
      if (count === 2)
        await page.waitForFunction("document.body.style.background === 'rgb(0, 51, 102)'");
    };
    const { base, head } = captureRounds(2);
    assert.deepEqual(
      await Promise.all([
        colorOf('/turns-blue', waitForBlue, { rounds: base }),
        colorOf('/turns-blue', () => undefined, { rounds: head }),
      ]),
      [
        [0, 51, 102],
        [0, 51, 102],
      ],
    );
  });

  part('a page that never rests', async (browser) => {
    // No capture begins after the first one that is three seconds late. The second capture ends
    // later than that but began in time, so a third one follows. It begins late on every machine,
    // which keeps the count the same when a capture stalls. A page at rest by then has no warning.
    const changeUntil = async (lastChange) => {
      let captures = 0;
      const slow = beforeCaptures(browser, async (page, count) => {
        captures = count;
        const blue = Math.min(count, lastChange);
        await page.evaluate(`document.body.style.background = 'rgb(0, 51, ${blue})'`);
        if (count === 2) await new Promise((resolve) => setTimeout(resolve, 2900));
      });
      const { captureWarnings } = await collectPageSnapshot(
        slow,
        `${origin}/plain`,
        viewport,
        15000,
      );
      return { captures, warnings: captureWarnings.map((text) => text.split(' at ')[0]) };
    };
    assert.deepEqual(await Promise.all([Infinity, 2].map(changeUntil)), [
      { captures: 3, warnings: ['Content changed between two captures 250 ms apart'] },
      { captures: 3, warnings: [] },
    ]);
  });

  part('a page that opens another document during the capture', async (browser) => {
    // The findings have to belong to the document in the screenshot.
    const moving = beforeCaptures(browser, async (page, count) => {
      if (count === 1) await page.goto(`${origin}/broken`);
    });
    const moved = await collectPageSnapshot(moving, `${origin}/fixed`, viewport, 15000);
    assert.equal(pixelAt(moved.screenshot, 0, 0).height, 900);
    assert.deepEqual(
      moved.layoutIssues.map((issue) => issue.type),
      ['broken-image', 'broken-image'],
    );
    assert.match(moved.captureWarnings.join(' '), /different origin or path/);
  });

  // Nothing differs between the two builds, but one server answers four seconds later.
  for (const late of ['base', 'head'])
    part(`a ${late} server that answers late`, async () => {
      const { summary, results } = await runReview({
        baseUrl: `${origin}/late?${late}`,
        headUrl: `${headOrigin}/late?${late}`,
        viewports: [viewport],
      });
      const [check] = results;
      assert.equal(summary.status, 'pass', JSON.stringify(summary));
      assert.equal(check.screenshots.diffPixels, 0);
      assert.deepEqual([check.newConsoleIssues, check.existingConsoleIssues], [[], []]);
      assert.deepEqual([check.networkDiff.added, check.networkDiff.removed], [[], []]);
      assert.equal(check.captureWarnings, undefined);
      const image = Buffer.from(check.screenshots.headDataUrl.split(',')[1], 'base64');
      assert.deepEqual(pixelAt(image, 10, 100).rgb, [255, 204, 0]);
    });

  // The two builds are the same again. One capture of base takes longer, as on a busy computer, and
  // its page changes in the meantime. Both sides must show the page before or after that change.
  part('a capture that the computer holds up', async (browser) => {
    const cases = [
      { capture: 1, ms: 2700, late: '' },
      { capture: 2, ms: 2700, late: 'base' },
      { capture: 2, ms: 2700, late: 'head' },
      { capture: 2, ms: 5000, late: '' },
    ];
    const compare = async ({ capture, ms, late }) => {
      const slow = beforeCaptures(browser, async (_page, count) => {
        if (count === capture) await new Promise((resolve) => setTimeout(resolve, ms));
      });
      const rounds = captureRounds(2);
      const collect = (side, sideBrowser, url) =>
        collectPageSnapshot(sideBrowser, `${url}/late?${late}`, viewport, 15000, {
          rounds: rounds[side],
        });
      const [base, head] = await Promise.all([
        collect('base', slow, origin),
        collect('head', browser, headOrigin),
      ]);
      const counts = ({ consoleIssues, networkRequests }) => [
        consoleIssues.length,
        networkRequests.length,
      ];
      const found = JSON.stringify({ capture, ms, late, base: counts(base), head: counts(head) });
      assert.equal(compareScreenshots(base.screenshot, head.screenshot).diffPixels, 0, found);
      assert.deepEqual(counts(base), counts(head), found);
    };
    await Promise.all(cases.map(compare));
  });

  part('credentials in a target URL', async (browser) => {
    // Credentials in a target URL sign the browser in and stay out of every result and error.
    const withCredentials = (value) => value.replace('://', '://' + TEST_LOGIN + '@');
    const basic = await collectPageSnapshot(
      browser,
      withCredentials(origin) + '/basic',
      viewport,
      15000,
    );
    assert.equal(basic.url, origin + '/basic');
    assert.deepEqual(basic.consoleIssues, []);
    assert.deepEqual(basic.captureWarnings, []);
    assert.deepEqual(
      basic.networkRequests.map((request) => [request.path, request.status]),
      [['/basic-data', 200]],
    );
    const basicReview = await runReview({
      baseUrl: withCredentials(origin),
      headUrl: withCredentials(headOrigin),
      routes: ['/basic'],
      viewports: [viewport],
      crawl: true,
      maxRoutes: 2,
    });
    assert.equal(basicReview.summary.status, 'pass');
    assert.equal(basicReview.baseUrl, origin + '/');
    assert.equal(basicReview.headUrl, headOrigin + '/');
    assert.equal(basicReview.results[0].baseUrl, origin + '/basic');
    assert.equal(basicReview.results[0].headUrl, headOrigin + '/basic');
    assert.deepEqual(basicReview.routes, ['/basic', '/basic-next']);
    assert.ok(!JSON.stringify(basicReview).includes(TEST_PASSWORD));
    for (const run of [
      () => collectPageSnapshot(browser, withCredentials('http://127.0.0.1:9/'), viewport, 2000),
      () => discoverRoutes(withCredentials('http://127.0.0.1:9/'), { browser, timeoutMs: 2000 }),
    ]) {
      await assert.rejects(run(), (error) => {
        assert.match(error.message, /^Failed to navigate to http:\/\/127\.0\.0\.1:9\/: /);
        assert.ok(!error.message.includes(TEST_PASSWORD), error.message);
        return true;
      });
    }
  });

  part('a paused video, color schemes and content that appears on scroll', async (browser) => {
    // A playing video is paused on its first frame (red), whenever the capture happens.
    const videoSnapshot = await collectPageSnapshot(browser, `${origin}/video`, viewport, 15000);
    const video = PNG.sync.read(videoSnapshot.screenshot);
    const videoPixel = [
      ...video.data.subarray((160 * video.width + 160) * 4, (160 * video.width + 160) * 4 + 3),
    ];
    assert.ok(
      videoPixel[0] > 180 && videoPixel[1] < 90 && videoPixel[2] < 90,
      `video frame is not the first one: rgb(${videoPixel.join(', ')})`,
    );

    // The page renders its light theme by default and its dark theme on request.
    const themeAt = (snapshot) => pixelAt(snapshot.screenshot, 300, 300).rgb;
    assert.deepEqual(
      themeAt(await collectPageSnapshot(browser, `${origin}/scheme`, viewport, 15000)),
      [255, 255, 255],
    );
    assert.deepEqual(
      themeAt(
        await collectPageSnapshot(browser, `${origin}/scheme`, viewport, 15000, {
          colorScheme: 'dark',
        }),
      ),
      [0, 0, 128],
    );
    for (const options of [{}, { colorScheme: 'dark' }]) {
      const target = { routes: ['/scheme'], viewports: [viewport], ...options };
      const expected = options.colorScheme ?? 'light';
      const compared = await runReview({ baseUrl: origin, headUrl: origin, ...target });
      assert.equal(compared.colorScheme, expected);
      assert.equal((await runInspect({ url: origin, ...target })).colorScheme, expected);
    }

    // Content that appears on scroll is missing by default and present with the page walk.
    const lateAt = (snapshot) => pixelAt(snapshot.screenshot, 100, 3100).rgb;
    const unscrolled = await collectPageSnapshot(browser, `${origin}/reveal`, viewport, 15000);
    assert.notDeepEqual(lateAt(unscrolled), [255, 0, 0]);
    const walked = await collectPageSnapshot(browser, `${origin}/reveal`, viewport, 15000, {
      scrollPage: true,
    });
    assert.deepEqual(lateAt(walked), [255, 0, 0]);
    assert.deepEqual(walked.captureWarnings, []);
    assert.deepEqual(videoSnapshot.captureWarnings, []);
  });

  part('targets with a path', async () => {
    const compare = (basePath, headPath, options = {}) =>
      runReview({
        baseUrl: origin + basePath,
        headUrl: origin + headPath,
        viewports: [viewport],
        ...options,
      });
    const opened = (report) =>
      report.results.map((check) =>
        [check.route, check.baseUrl, check.headUrl].map((text) => text.replace(origin, '')),
      );

    // Links that leave the folder of the preview have no counterpart in the other one.
    const previews = await compare('/pr-1/', '/pr-2/', { crawl: true });
    assert.deepEqual(opened(previews), [
      ['/', '/pr-1/', '/pr-2/'],
      ['/pricing', '/pr-1/pricing', '/pr-2/pricing'],
    ]);
    assert.deepEqual(
      previews.results.map((check) => check.screenshots.changed),
      [true, false],
    );
    // A target can name the file of its start page.
    const files = await compare('/pr-1/index.html', '/pr-2/index.html', { crawl: true });
    assert.deepEqual(opened(files), [
      ['/', '/pr-1/index.html', '/pr-2/index.html'],
      ['/pricing', '/pr-1/pricing', '/pr-2/pricing'],
    ]);
    // A link to the start page does not lead to a second check of it when the target has a query,
    // such as the token of a preview.
    assert.deepEqual(await discoverRoutes(`${origin}/?token=a`), ['/', '/plain']);
    // Both builds can lack the page, which looks like a check without findings.
    const missing = await compare('/pr-1', '/pr-2', { routes: ['/prices'] });
    assert.deepEqual(opened(missing), [['/prices', '/pr-1/prices', '/pr-2/prices']]);
    assert.deepEqual(missing.results[0].captureWarnings, [
      'The main document returned HTTP 404. Check the address and the server before you accept the result.',
    ]);
    await assert.rejects(compare('/?build=1', '/?build=2', { routes: ['/plain'] }), {
      message:
        'Base and head open the same page for the route "/plain". A route keeps only the host and the path of a target URL, so both targets need a different host, port or path.',
    });

    // One page is the route itself, and the crawler covers the site of that page.
    const page = await runInspect({
      url: `${origin}/pr-2/`,
      viewports: [viewport],
      crawl: true,
    });
    assert.deepEqual(page.routes, ['/pr-2/', '/pr-2/pricing', '/plain']);
    assert.equal(page.results[0].url, `${origin}/pr-2/`);
  });

  part('broken images, native dialogs, new tabs and refused requests', async (browser) => {
    // A broken image is the same finding on both builds even when its query changes per load.
    const broken = await runReview({
      baseUrl: origin,
      headUrl: headOrigin,
      routes: ['/broken'],
      viewports: [viewport],
    });
    assert.deepEqual(broken.results[0].newLayoutIssues, []);
    assert.deepEqual(
      broken.results[0].existingLayoutIssues.map((issue) => issue.detail),
      ['Broken image: /missing.png', 'Broken image: data:image/png;base64'],
    );
    assert.equal(broken.summary.newLayoutIssues, 0);
    // The two builds run on two ports, which alone must not make a finding new.
    const own = await runReview({
      baseUrl: origin,
      headUrl: headOrigin,
      routes: ['/own-address'],
      viewports: [viewport],
    });
    const [ownCheck] = own.results;
    assert.deepEqual(ownCheck.newLayoutIssues, []);
    assert.deepEqual(
      ownCheck.existingLayoutIssues.map((issue) => issue.detail),
      [
        `Broken image: ${headOrigin.toUpperCase()}/missing.png`,
        `Broken image: ${headOrigin.slice('http:'.length)}/missing.png`,
        'Broken image: http://127.0.0.1:9/missing.png',
      ],
    );
    assert.deepEqual(ownCheck.newConsoleIssues, []);
    assert.ok(ownCheck.existingConsoleIssues.some((issue) => issue.message.includes("'ws://")));

    // A site can send its visitor to another address, which then differs as well.
    const doors = await Promise.all(
      [origin, headOrigin].map(async (site) => {
        const door = createServer((_request, response) => {
          response.writeHead(302, { location: `${site}/own-address` }).end();
        });
        await new Promise((resolve) => door.listen(0, '127.0.0.1', resolve));
        return door;
      }),
    );
    try {
      const [baseUrl, headUrl] = doors.map((door) => `http://127.0.0.1:${door.address().port}`);
      const moved = await runReview({ baseUrl, headUrl, viewports: [viewport] });
      assert.equal(moved.results[0].existingLayoutIssues.length, 3);
      assert.deepEqual(
        [moved.results[0].newLayoutIssues, moved.results[0].newConsoleIssues],
        [[], []],
      );
    } finally {
      for (const door of doors) door.close();
    }

    // Two previews of one site differ in their folder. A request that fails only in head counts.
    const folders = await runReview({
      baseUrl: `${origin}/pr-1/`,
      headUrl: `${origin}/pr-2/`,
      routes: ['/own'],
      viewports: [viewport],
    });
    const [folderCheck] = folders.results;
    assert.equal(folderCheck.existingLayoutIssues.length, 1);
    assert.deepEqual(folderCheck.newLayoutIssues, []);
    assert.deepEqual(folderCheck.networkDiff, {
      added: [],
      removed: [],
      statusChanged: [
        {
          method: 'GET',
          path: '/pr-2/api/users',
          baseStatus: 200,
          headStatus: 503,
          isRegression: true,
        },
      ],
      responseKeysChanged: [],
    });
    assert.deepEqual(
      folderCheck.newConsoleIssues.map((issue) => /status of 503/.test(issue.message)),
      [true],
    );

    // Native dialogs are dismissed and reported, so a confirm that was answered Cancel is visible.
    const dialogs = await collectPageSnapshot(browser, `${origin}/dialogs`, viewport, 15000);
    assert.deepEqual(dialogs.captureWarnings, [
      'The page opened 2 native dialogs (alert, confirm). Each one was dismissed, which answers a confirm or prompt with Cancel. Check that the screenshot shows the intended state.',
    ]);
    // A new tab or window is reported because only the original page is captured.
    const opens = await collectPageSnapshot(browser, `${origin}/opens`, viewport, 15000, {
      steps: [
        { action: 'click', selector: '#tab' },
        { action: 'click', selector: '#win' },
      ],
    });
    assert.deepEqual(opens.captureWarnings, [
      'The page opened 2 new tabs or windows. Only the original page was captured.',
    ]);
    assert.deepEqual(
      browser.contexts().map((context) => context.pages().length),
      [],
    );
    // Requests that the server refused for sign-in reasons are reported even when both builds match.
    const refused = await runReview({
      baseUrl: origin,
      headUrl: headOrigin,
      routes: ['/denied'],
      viewports: [viewport],
    });
    assert.equal(refused.summary.status, 'pass');
    assert.deepEqual(refused.results[0].captureWarnings, [
      'Requests from the page returned HTTP 401 or 403 on 2 paths. Confirm the sign-in state and role before you accept the result.',
    ]);
  });

  part('expired cookies', async () => {
    // An expired cookie in the saved state is reported before the capture warnings of each check.
    const stateDir = mkdtempSync(path.join(tmpdir(), 'urk-cookie-'));
    try {
      const storageState = path.join(stateDir, 'state.json');
      const cookie = { name: 'sid', value: 'private-fixture', domain: '127.0.0.1', path: '/' };
      writeFileSync(
        storageState,
        JSON.stringify({ cookies: [{ ...cookie, expires: 1 }], origins: [] }),
      );
      const expiredText =
        'Storage state has 1 expired cookie for the target site. Sign in again and save the state with Playwright storageState() if the page appears signed out.';
      const staleInspect = await runInspect({
        url: origin,
        routes: ['/text'],
        viewports: [viewport],
        storageState,
      });
      assert.deepEqual(staleInspect.results[0].captureWarnings, [expiredText]);
      const staleReview = await runReview({
        baseUrl: origin,
        headUrl: headOrigin,
        routes: ['/text'],
        viewports: [viewport],
        storageState,
      });
      assert.deepEqual(staleReview.results[0].captureWarnings, [expiredText]);
      assert.doesNotMatch(JSON.stringify([staleInspect, staleReview]), /private-fixture/);
      writeFileSync(
        storageState,
        JSON.stringify({ cookies: [{ ...cookie, expires: -1 }], origins: [] }),
      );
      const fresh = await runInspect({
        url: origin,
        routes: ['/text'],
        viewports: [viewport],
        storageState,
      });
      assert.equal(fresh.results[0].captureWarnings, undefined);
    } finally {
      rmSync(stateDir, { recursive: true, force: true });
    }
  });

  part('a sign-in saved for another address', async () => {
    // Both sides show the same signed-out screen then, and only a warning can tell.
    const stateDir = mkdtempSync(path.join(tmpdir(), 'urk-address-'));
    try {
      const storageState = path.join(stateDir, 'state.json');
      const cookie = { name: 'sid', value: 'private-fixture', path: '/', expires: -1 };
      const signedInAt = (...addresses) =>
        addresses.map((address) => ({
          origin: address,
          localStorage: [{ name: 'access_token', value: 'private-fixture' }],
        }));
      const shared = { routes: ['/text'], viewports: [viewport], storageState };
      const warningsOf = async (state) => {
        writeFileSync(storageState, JSON.stringify({ cookies: [], origins: [], ...state }));
        const review = await runReview({ baseUrl: origin, headUrl: headOrigin, ...shared });
        const inspect = await runInspect({ url: headOrigin, ...shared });
        assert.doesNotMatch(JSON.stringify([review, inspect]), /private-fixture|access_token/);
        return [review, inspect].map(({ results }) => results[0].captureWarnings);
      };
      const [both, single] = await warningsOf({ origins: signedInAt('http://localhost:3000') });
      assert.equal(both.length, 1);
      assert.match(both[0], /^Storage state has a sign-in token in localStorage for another port /);
      assert.deepEqual(single, both);
      assert.deepEqual(await warningsOf({ origins: signedInAt(origin) }), [
        [`Head only: ${both[0]}`],
        both,
      ]);
      const [host, hostSingle] = await warningsOf({
        cookies: [{ ...cookie, domain: 'localhost' }],
      });
      assert.equal(host.length, 1);
      assert.match(host[0], /^Storage state has no cookie or localStorage for this address/);
      assert.deepEqual(hostSingle, host);
      for (const works of [
        { origins: signedInAt(origin, headOrigin) },
        { cookies: [{ ...cookie, domain: '127.0.0.1' }] },
      ])
        assert.deepEqual(await warningsOf(works), [undefined, undefined]);
    } finally {
      rmSync(stateDir, { recursive: true, force: true });
    }
  });

  part('scroll containers and a fixed header', async (browser) => {
    // Hidden and off-screen scroll containers do not hide captured content.
    const drawer = await collectPageSnapshot(browser, `${origin}/drawer`, viewport, 15000);
    assert.deepEqual(drawer.captureWarnings, []);

    // Content inside an inner scroll container is reported, not silently dropped.
    const inner = await collectPageSnapshot(browser, `${origin}/inner`, viewport, 15000);
    assert.equal(pixelAt(inner.screenshot, 0, 0).height, 900);
    assert.equal(inner.captureWarnings.length, 1);
    assert.match(inner.captureWarnings[0], /Inner scroll container "div#app" holds 4000px/);

    // Full-page capture keeps 100vh at the viewport height and paints a fixed header once.
    const fixed = await collectPageSnapshot(browser, `${origin}/fixed`, viewport, 15000);
    assert.equal(pixelAt(fixed.screenshot, 0, 0).height, 2900);
    assert.deepEqual(pixelAt(fixed.screenshot, 700, 25).rgb, [0, 0, 255]);
    assert.deepEqual(pixelAt(fixed.screenshot, 700, 899).rgb, [255, 255, 255]);
    assert.deepEqual(pixelAt(fixed.screenshot, 700, 925).rgb, [0, 255, 0]);
    assert.deepEqual(pixelAt(fixed.screenshot, 700, 2000).rgb, [0, 255, 0]);

    // Two captures of the same page are pixel-identical.
    const again = await collectPageSnapshot(browser, `${origin}/fixed`, viewport, 15000);
    assert.equal(compareScreenshots(fixed.screenshot, again.screenshot).diffPixels, 0);
  });

  part('a moving canvas', async (browser) => {
    // A canvas that keeps drawing is reported with its position, and a mask silences it.
    const canvas = await collectPageSnapshot(browser, `${origin}/canvas`, viewport, 15000);
    assert.deepEqual(canvas.captureWarnings, [
      'Content changed between two captures 250 ms apart at x=100, y=100, 200x200. An animated image, a canvas drawing or a late widget is still moving there: cover it with --mask.',
    ]);
    const maskedCanvas = await collectPageSnapshot(browser, `${origin}/canvas`, viewport, 15000, {
      mask: ['#c'],
    });
    assert.deepEqual(maskedCanvas.captureWarnings, []);
  });

  part('rendered text', async (browser) => {
    // Rendered text: anti-aliased glyphs must not produce false diffs between two captures,
    // and a one pixel horizontal shift of the paragraph must still count as a visual change.
    const text = await collectPageSnapshot(browser, `${origin}/text`, viewport, 15000);
    const textAgain = await collectPageSnapshot(browser, `${origin}/text`, viewport, 15000);
    const sameText = compareScreenshots(text.screenshot, textAgain.screenshot);
    assert.equal(sameText.diffPixels, 0);
    assert.equal(sameText.changed, false);
    const shifted = await collectPageSnapshot(browser, `${origin}/text-shifted`, viewport, 15000);
    const shiftedText = compareScreenshots(text.screenshot, shifted.screenshot);
    assert.ok(shiftedText.diffPixels > 1000, `1px text shift: ${shiftedText.diffPixels} px`);
    assert.equal(shiftedText.changed, true);
    assert.ok(shiftedText.regionCount >= 1);
  });

  part('a strict CSP, a running transition and a slow lazy image', async (browser) => {
    // A strict style-src CSP must not abort the capture.
    const csp = await collectPageSnapshot(browser, `${origin}/csp`, viewport, 15000);
    assert.equal(pixelAt(csp.screenshot, 0, 0).width, 1440);

    // A transition that is already running is captured in its end state.
    const transition = await collectPageSnapshot(browser, `${origin}/transition`, viewport, 15000);
    assert.deepEqual(pixelAt(transition.screenshot, 150, 150).rgb, [0, 0, 0]);

    // A slow lazy image far below the fold is loaded before the screenshot.
    const lazy = await collectPageSnapshot(browser, `${origin}/lazy`, viewport, 15000);
    assert.deepEqual(pixelAt(lazy.screenshot, 100, 8100).rgb, [255, 0, 0]);
    assert.deepEqual(lazy.layoutIssues, []);
    assert.deepEqual(csp.captureWarnings, []);
  });

  await Promise.all(parts);
});
