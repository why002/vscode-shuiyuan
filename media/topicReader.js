(function () {
  const vscode = acquireVsCodeApi();
  const content = document.getElementById('content');
  const posts = document.getElementById('posts');
  const footer = document.getElementById('reader-footer');

  let mathJaxReady = false;

  function renderMath() {
    const mathJax = window.MathJax;
    if (!mathJaxReady || !mathJax || !mathJax.typesetPromise || !content) {
      return;
    }
    const pending = [];
    Array.prototype.forEach.call(content.querySelectorAll('.math'), function (node) {
      if (node.getAttribute('data-math-rendered')) {
        return;
      }
      const tex = node.textContent || '';
      if (!tex.trim()) {
        return;
      }
      node.setAttribute('data-math-rendered', 'true');
      const isBlock = node.tagName === 'DIV';
      const wrapper = document.createElement(isBlock ? 'div' : 'span');
      wrapper.className = 'math-container ' + (isBlock ? 'block-math' : 'inline-math');
      wrapper.style.display = 'none';
      wrapper.textContent = (isBlock ? '\\[' : '\\(') + tex + (isBlock ? '\\]' : '\\)');
      node.after(wrapper);
      pending.push({ original: node, wrapper: wrapper });
    });
    if (!pending.length) {
      return;
    }
    mathJax
      .typesetPromise(
        pending.map(function (item) {
          return item.wrapper;
        }),
      )
      .then(function () {
        pending.forEach(function (item) {
          if (!item.original.isConnected) {
            item.wrapper.remove();
            return;
          }
          item.original.setAttribute('hidden', '');
          item.wrapper.style.removeProperty('display');
        });
      })
      .catch(function () {
        pending.forEach(function (item) {
          item.wrapper.remove();
          item.original.removeAttribute('data-math-rendered');
        });
      });
  }

  if (window.MathJax && window.MathJax.startup && window.MathJax.startup.promise) {
    window.MathJax.startup.promise.then(function () {
      mathJaxReady = true;
      renderMath();
    });
  }

  const secureRequested = new Set();
  const secureLoaded = new Map();
  let secureObserver;

  function requestSecureImage(url) {
    if (!url) {
      return;
    }
    const cached = secureLoaded.get(url);
    if (cached) {
      applySecureImage(url, cached);
      return;
    }
    if (secureRequested.has(url)) {
      return;
    }
    secureRequested.add(url);
    vscode.postMessage({ type: 'fetchImage', src: url });
  }

  function applySecureImage(url, src) {
    secureImages(url).forEach(function (img) {
      img.removeAttribute('data-secure-src');
      img.src = src;
    });
  }

  function attachSecureImages(root) {
    if (!root) {
      return;
    }
    const images = Array.prototype.slice.call(root.querySelectorAll('img[data-secure-src]'));
    if (!images.length) {
      return;
    }
    if (!('IntersectionObserver' in window)) {
      images.forEach(function (img) {
        requestSecureImage(img.getAttribute('data-secure-src'));
      });
      return;
    }
    if (!secureObserver) {
      secureObserver = new IntersectionObserver(
        function (entries) {
          entries.forEach(function (entry) {
            if (!entry.isIntersecting) {
              return;
            }
            secureObserver.unobserve(entry.target);
            requestSecureImage(entry.target.getAttribute('data-secure-src'));
          });
        },
        { rootMargin: '600px 0px' },
      );
    }
    images.forEach(function (img) {
      secureObserver.observe(img);
    });
  }

  function secureImages(url) {
    return Array.prototype.filter.call(document.querySelectorAll('img[data-secure-src]'), function (img) {
      return img.getAttribute('data-secure-src') === url;
    });
  }

  let imageErrorCount = 0;

  document.addEventListener(
    'error',
    function (event) {
      const target = event.target;
      if (!target || target.tagName !== 'IMG') {
        return;
      }
      imageErrorCount += 1;
      if (imageErrorCount <= 5) {
        vscode.postMessage({ type: 'imageError', src: target.currentSrc || target.src || '' });
      }
    },
    true,
  );

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function updateFooter(hasMore) {
    if (!footer) {
      return;
    }
    footer.innerHTML = hasMore
      ? '<button id="load-more" class="reader-button">加载更多楼层</button>'
      : '<span class="reader-status">已加载全部楼层</span>';
  }

  function jumpScroll(scroll) {
    if (scroll === undefined || scroll === null) {
      return;
    }
    const list = posts ? posts.querySelectorAll('.reader-post') : [];
    let target = null;
    if (scroll === 'bottom') {
      target = list.length ? list[list.length - 1] : null;
    } else if (typeof scroll === 'number') {
      for (let i = 0; i < list.length; i += 1) {
        const floor = parseInt(list[i].getAttribute('data-floor') || '0', 10);
        if (floor >= scroll) {
          target = list[i];
          break;
        }
      }
      if (!target && list.length) {
        target = list[list.length - 1];
      }
    }
    if (!target) {
      window.scrollTo(0, 0);
      return;
    }
    target.scrollIntoView({ block: 'start' });
    target.classList.add('reader-post-jump');
    setTimeout(function () {
      target.classList.remove('reader-post-jump');
    }, 1600);
  }

  const pageRefreshAt = new Map();
  let nextPagePending = false;
  let previousPagePending = false;

  function checkEdgeLoad() {
    if (document.visibilityState === 'hidden' || !posts) {
      return;
    }
    const height = document.documentElement.scrollHeight;
    const scrollTop = window.scrollY;
    if (!nextPagePending && window.innerHeight + scrollTop >= height - 300) {
      const more = document.getElementById('load-more');
      if (more && !more.disabled) {
        nextPagePending = true;
        more.disabled = true;
        more.textContent = '加载中…';
        vscode.postMessage({ type: 'loadMore' });
        setTimeout(function () {
          nextPagePending = false;
        }, 5000);
      }
    }
    if (!previousPagePending && scrollTop <= 120) {
      const first = posts.querySelector('.reader-post');
      const page = first ? parseInt(first.getAttribute('data-page') || '0', 10) : 0;
      if (page > 1) {
        previousPagePending = true;
        vscode.postMessage({ type: 'loadPrevious' });
        setTimeout(function () {
          previousPagePending = false;
        }, 5000);
      }
    }
  }

  function reportVisiblePages() {
    if (!posts || document.visibilityState === 'hidden') {
      return;
    }
    const now = Date.now();
    const visible = new Set();
    Array.prototype.forEach.call(posts.querySelectorAll('.reader-post'), function (article) {
      const rect = article.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > window.innerHeight) {
        return;
      }
      const page = parseInt(article.getAttribute('data-page') || '0', 10);
      if (page > 0) {
        visible.add(page);
      }
    });
    const targets = [];
    const pages = Array.from(visible);
    for (let i = 0; i < pages.length && targets.length < 3; i += 1) {
      const page = pages[i];
      if ((pageRefreshAt.get(page) || 0) + 25000 > now) {
        continue;
      }
      pageRefreshAt.set(page, now);
      targets.push(page);
    }
    if (targets.length) {
      vscode.postMessage({ type: 'refreshPages', pages: targets });
    }
  }

  let refreshScrollTimer;
  let edgeScrollTimer;

  window.addEventListener('scroll', function () {
    if (refreshScrollTimer) {
      clearTimeout(refreshScrollTimer);
    }
    refreshScrollTimer = setTimeout(function () {
      refreshScrollTimer = undefined;
      reportVisiblePages();
    }, 400);
    if (edgeScrollTimer) {
      clearTimeout(edgeScrollTimer);
    }
    edgeScrollTimer = setTimeout(function () {
      edgeScrollTimer = undefined;
      checkEdgeLoad();
    }, 250);
  });

  setInterval(reportVisiblePages, 30000);

  function sendJumpFloor() {
    const input = document.querySelector('.reader-floor-input');
    const floor = input ? parseInt(input.value, 10) : NaN;
    if (!isFinite(floor) || floor < 1) {
      if (input) {
        input.focus();
      }
      return;
    }
    vscode.postMessage({ type: 'jumpFloor', floor: floor });
  }

  function showError(message) {
    if (!footer) {
      return;
    }
    footer.innerHTML =
      '<span class="reader-status">加载失败：' +
      escapeHtml(message) +
      '</span> <button id="load-more" class="reader-button">重试</button>';
  }

  window.addEventListener('message', function (event) {
    const data = event.data || {};
    if (data.type === 'append' && typeof data.html === 'string' && posts) {
      posts.insertAdjacentHTML('beforeend', data.html);
      attachSecureImages(posts);
      renderMath();
      updateFooter(Boolean(data.hasMore));
      nextPagePending = false;
      setTimeout(checkEdgeLoad, 120);
      return;
    }
    if (data.type === 'prepend' && typeof data.html === 'string' && posts) {
      const before = document.documentElement.scrollHeight;
      posts.insertAdjacentHTML('afterbegin', data.html);
      window.scrollBy(0, document.documentElement.scrollHeight - before);
      attachSecureImages(posts);
      renderMath();
      previousPagePending = false;
      return;
    }
    if (data.type === 'replace' && typeof data.html === 'string' && posts) {
      posts.innerHTML = data.html;
      attachSecureImages(posts);
      renderMath();
      updateFooter(Boolean(data.hasMore));
      nextPagePending = false;
      previousPagePending = false;
      jumpScroll(data.scroll);
      setTimeout(checkEdgeLoad, 120);
      return;
    }
    if (data.type === 'imageReady' && typeof data.url === 'string' && typeof data.src === 'string') {
      secureLoaded.set(data.url, data.src);
      applySecureImage(data.url, data.src);
      return;
    }
    if (data.type === 'imageFailed' && typeof data.url === 'string') {
      secureRequested.delete(data.url);
      secureImages(data.url).forEach(function (img) {
        img.classList.add('secure-image-failed');
        img.title = '图片加载失败';
      });
      return;
    }
    if (data.type === 'updatePage' && typeof data.html === 'string' && posts) {
      const existing = posts.querySelectorAll('.reader-post[data-page="' + data.page + '"]');
      const template = document.createElement('div');
      template.innerHTML = data.html;
      const incoming = Array.prototype.slice.call(template.children);
      if (existing.length) {
        const anchor = existing[0];
        incoming.forEach(function (node) {
          posts.insertBefore(node, anchor);
        });
        Array.prototype.forEach.call(existing, function (node) {
          node.remove();
        });
      } else {
        incoming.forEach(function (node) {
          posts.appendChild(node);
        });
      }
      attachSecureImages(posts);
      renderMath();
      updateFooter(Boolean(data.hasMore));
      return;
    }
    if (data.type === 'footer') {
      updateFooter(Boolean(data.hasMore));
      nextPagePending = false;
      return;
    }
    if (data.type === 'error' && typeof data.message === 'string') {
      nextPagePending = false;
      previousPagePending = false;
      showError(data.message);
      return;
    }
  });

  document.addEventListener('click', function (event) {
    const target = event.target;
    const load = target && target.closest ? target.closest('#load-more') : null;
    if (load) {
      load.disabled = true;
      load.textContent = '加载中…';
      vscode.postMessage({ type: 'loadMore' });
      return;
    }
    const action = target && target.closest ? target.closest('[data-action]') : null;
    if (action) {
      const type = action.getAttribute('data-action');
      if (type === 'jump-floor') {
        sendJumpFloor();
      } else if (type === 'jump-last') {
        vscode.postMessage({ type: 'jumpLast' });
      } else if (type === 'reply-post') {
        const floor = parseInt(action.getAttribute('data-post-number') || '0', 10);
        if (floor > 0) {
          vscode.postMessage({ type: 'replyPost', postNumber: floor });
        }
      } else if (type === 'reply') {
        vscode.postMessage({ type: 'reply' });
      } else if (type === 'open-topic') {
        vscode.postMessage({ type: 'openTopic' });
      }
      return;
    }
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

  document.addEventListener('keydown', function (event) {
    if (event.key !== 'Enter') {
      return;
    }
    const input = event.target;
    if (!input || !input.classList || !input.classList.contains('reader-floor-input')) {
      return;
    }
    event.preventDefault();
    sendJumpFloor();
  });

  attachSecureImages(document);
  setTimeout(checkEdgeLoad, 300);
})();
