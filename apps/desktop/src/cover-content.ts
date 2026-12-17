// Run in the destination document. Watch the initial render and history restore
// without polling across processes. Keep one paint between readiness and reveal.
export const waitForChat = (limitMs: number) => `new Promise(resolve => {
  const observer = new MutationObserver(check);
  const timeout = setTimeout(finish, ${limitMs});
  function finish() {
    observer.disconnect();
    clearTimeout(timeout);
    resolve(true);
  }
  function check() {
    const root = document.getElementById('root');
    if (!root?.firstElementChild || document.querySelector('.hive-loading, .conversation[aria-busy="true"]')) return;
    observer.disconnect();
    requestAnimationFrame(() => requestAnimationFrame(finish));
  }
  observer.observe(document, { subtree: true, childList: true, attributeFilter: ['aria-busy', 'class'] });
  check();
})`;

// Load the empty, isolated document in parallel with capture. The screenshot
// never becomes part of a navigation URL.
export const coverPage = `<!doctype html><html><head>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<style>
  html, body { margin: 0; height: 100%; overflow: hidden; background: transparent; }
  img { display: block; width: 100vw; height: 100vh; user-select: none; -webkit-user-drag: none; }
</style>
<script>
  window.showStill = async (jpeg) => {
    const image = document.querySelector('img');
    image.src = 'data:image/jpeg;base64,' + jpeg;
    await image.decode();
  };
  window.fade = async () => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    await document.body.animate({ opacity: [1, 0] }, {
      duration: 90, easing: 'ease-out', fill: 'forwards'
    }).finished;
  };
</script></head>
<body><img alt=""></body></html>`;
