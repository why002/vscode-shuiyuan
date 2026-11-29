(function () {
  const vscode = acquireVsCodeApi();
  const content = document.getElementById('content');

  window.addEventListener('message', function (event) {
    const data = event.data || {};
    if (data.type === 'render' && typeof data.html === 'string') {
      const previous = window.scrollY;
      content.innerHTML = data.html;
      window.scrollTo(0, Math.min(previous, document.body.scrollHeight));
    }
  });

  document.addEventListener('click', function (event) {
    const target = event.target;
    const anchor = target && target.closest ? target.closest('a') : null;
    if (anchor) {
      const rawHref = anchor.getAttribute('href') || '';
      if (!rawHref || rawHref.charAt(0) === '#') {
        return;
      }
      event.preventDefault();
      vscode.postMessage({ type: 'open', href: anchor.href });
      return;
    }
    const spoiler = target && target.closest ? target.closest('.spoiler') : null;
    if (spoiler) {
      spoiler.classList.toggle('revealed');
    }
  });
})();
