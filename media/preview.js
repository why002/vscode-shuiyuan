(function () {
  const vscode = acquireVsCodeApi();
  const content = document.getElementById('content');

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
      .typesetPromise(pending.map(function (item) {
        return item.wrapper;
      }))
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

  const tocState = { nav: null, toggle: null, links: [], headings: [], wide: false, open: false };
  const TOC_WIDE_MIN_WIDTH = 1040;

  function clearToc() {
    if (tocState.nav) {
      tocState.nav.remove();
      tocState.nav = null;
    }
    if (tocState.toggle) {
      tocState.toggle.remove();
      tocState.toggle = null;
    }
    tocState.links = [];
    tocState.headings = [];
    tocState.open = false;
    document.body.classList.remove('has-toc');
  }

  function collectTocEntries() {
    const marker = content.querySelector('[data-theme-toc]');
    if (!marker) {
      return null;
    }
    const entries = [];
    let counter = 0;
    Array.prototype.forEach.call(content.querySelectorAll('h1, h2, h3, h4, h5, h6'), function (heading) {
      const text = (heading.textContent || '').replace(/\s+/g, ' ').trim();
      if (!text) {
        return;
      }
      if (!heading.id) {
        let id;
        do {
          counter += 1;
          id = 'toc-heading-' + counter;
        } while (content.querySelector('#' + id));
        heading.id = id;
      }
      entries.push({
        heading: heading,
        id: heading.id,
        text: text,
        level: heading.tagName.charCodeAt(1) - 48,
      });
    });
    return entries;
  }

  function buildTocList(entries) {
    const list = document.createElement('ul');
    entries.forEach(function (entry) {
      const item = document.createElement('li');
      const link = document.createElement('a');
      link.href = '#' + entry.id;
      link.textContent = entry.text;
      link.title = entry.text;
      link.setAttribute('data-level', String(entry.level));
      item.appendChild(link);
      list.appendChild(item);
    });
    return list;
  }

  function setTocOpen(open) {
    tocState.open = open;
    if (tocState.nav) {
      tocState.nav.classList.toggle('preview-toc--open', open);
    }
    if (tocState.toggle) {
      tocState.toggle.setAttribute('aria-expanded', String(open));
    }
    if (open) {
      updateTocActive();
    }
  }

  function jumpToTocTarget(event) {
    const link = event.target && event.target.closest ? event.target.closest('a') : null;
    if (!link) {
      return;
    }
    const href = link.getAttribute('href') || '';
    if (href.charAt(0) !== '#') {
      return;
    }
    const target = document.getElementById(href.slice(1));
    if (!target) {
      return;
    }
    event.preventDefault();
    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (!tocState.wide) {
      setTocOpen(false);
    }
  }

  function refreshToc() {
    clearToc();
    tocState.wide = window.innerWidth >= TOC_WIDE_MIN_WIDTH;
    const entries = collectTocEntries();
    if (!entries || !entries.length) {
      return;
    }
    tocState.headings = entries.map(function (entry) {
      return entry.heading;
    });
    const nav = document.createElement('nav');
    nav.className = tocState.wide ? 'preview-toc' : 'preview-toc preview-toc--overlay';
    nav.setAttribute('aria-label', '目录');
    const title = document.createElement('div');
    title.className = 'preview-toc-title';
    title.textContent = '目录';
    nav.appendChild(title);
    nav.appendChild(buildTocList(entries));
    nav.addEventListener('click', jumpToTocTarget);
    document.body.appendChild(nav);
    tocState.nav = nav;
    tocState.links = Array.prototype.slice.call(nav.querySelectorAll('a'));
    if (tocState.wide) {
      document.body.classList.add('has-toc');
      setTocOpen(true);
      return;
    }
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'preview-toc-toggle';
    toggle.textContent = '目录';
    toggle.setAttribute('aria-expanded', 'false');
    toggle.addEventListener('click', function () {
      setTocOpen(!tocState.open);
    });
    document.body.appendChild(toggle);
    tocState.toggle = toggle;
    setTocOpen(false);
  }

  function revealTocLink(link) {
    const nav = tocState.nav;
    if (!nav || !link) {
      return;
    }
    const navRect = nav.getBoundingClientRect();
    const linkRect = link.getBoundingClientRect();
    if (linkRect.top < navRect.top + 28) {
      nav.scrollTop -= navRect.top + 28 - linkRect.top;
    } else if (linkRect.bottom > navRect.bottom - 8) {
      nav.scrollTop += linkRect.bottom - navRect.bottom + 8;
    }
  }

  function updateTocActive() {
    const links = tocState.links;
    const headings = tocState.headings;
    if (!links.length || !headings.length) {
      return;
    }
    let active = 0;
    headings.forEach(function (heading, index) {
      if (heading.getBoundingClientRect().top <= 80) {
        active = index;
      }
    });
    if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) {
      active = headings.length - 1;
    }
    links.forEach(function (link, index) {
      const isActive = index === active;
      link.classList.toggle('active', isActive);
      if (isActive) {
        link.setAttribute('aria-current', 'location');
      } else {
        link.removeAttribute('aria-current');
      }
    });
    revealTocLink(links[active]);
  }

  let tocScrollScheduled = false;
  window.addEventListener(
    'scroll',
    function () {
      if (!tocState.open || !tocState.links.length || tocScrollScheduled) {
        return;
      }
      tocScrollScheduled = true;
      requestAnimationFrame(function () {
        tocScrollScheduled = false;
        updateTocActive();
      });
    },
    { passive: true },
  );

  window.addEventListener('resize', function () {
    const wide = window.innerWidth >= TOC_WIDE_MIN_WIDTH;
    if (wide !== tocState.wide) {
      refreshToc();
    } else if (tocState.open) {
      updateTocActive();
    }
  });

  refreshToc();

  const footnoteTip = document.createElement('div');
  footnoteTip.className = 'footnote-tooltip';
  footnoteTip.hidden = true;
  document.body.appendChild(footnoteTip);

  function footnoteAnchorOf(node) {
    return node && node.closest ? node.closest('.footnote-ref a[data-footnote-title]') : null;
  }

  function hideFootnoteTip() {
    footnoteTip.hidden = true;
    footnoteTip.textContent = '';
  }

  function showFootnoteTip(anchor) {
    const text = anchor.getAttribute('data-footnote-title') || '';
    if (!text) {
      return;
    }
    footnoteTip.textContent = text;
    footnoteTip.hidden = false;
    const rect = anchor.getBoundingClientRect();
    const tipRect = footnoteTip.getBoundingClientRect();
    const margin = 8;
    const gap = 8;
    let top = rect.top - tipRect.height - gap;
    if (top < margin) {
      top = Math.min(rect.bottom + gap, window.innerHeight - tipRect.height - margin);
    }
    let left = rect.left + rect.width / 2 - tipRect.width / 2;
    left = Math.max(margin, Math.min(left, window.innerWidth - tipRect.width - margin));
    footnoteTip.style.top = Math.max(margin, top) + 'px';
    footnoteTip.style.left = left + 'px';
  }

  document.addEventListener('mouseover', function (event) {
    const anchor = footnoteAnchorOf(event.target);
    if (!anchor || (event.relatedTarget && anchor.contains(event.relatedTarget))) {
      return;
    }
    showFootnoteTip(anchor);
  });

  document.addEventListener('mouseout', function (event) {
    const anchor = footnoteAnchorOf(event.target);
    if (!anchor || (event.relatedTarget && anchor.contains(event.relatedTarget))) {
      return;
    }
    hideFootnoteTip();
  });

  document.addEventListener('focusin', function (event) {
    const anchor = footnoteAnchorOf(event.target);
    if (anchor) {
      showFootnoteTip(anchor);
    }
  });

  document.addEventListener('focusout', hideFootnoteTip);

  window.addEventListener('scroll', hideFootnoteTip, true);
  window.addEventListener('resize', hideFootnoteTip);

  function carouselSlides(track) {
    return Array.prototype.slice.call(track.children).filter(function (child) {
      return child.classList && child.classList.contains('bbcode-carousel__slide');
    });
  }

  function carouselIndex(track) {
    const slides = carouselSlides(track);
    if (!slides.length) {
      return 0;
    }
    const center = track.scrollLeft + track.clientWidth / 2;
    let best = 0;
    let min = Infinity;
    slides.forEach(function (slide, index) {
      const slideCenter = slide.offsetLeft + slide.offsetWidth / 2;
      const distance = Math.abs(slideCenter - center);
      if (distance < min) {
        min = distance;
        best = index;
      }
    });
    return best;
  }

  function scrollToSlide(track, index) {
    const slides = carouselSlides(track);
    if (!slides.length) {
      return;
    }
    const target = ((index % slides.length) + slides.length) % slides.length;
    slides[target].scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
  }

  function syncCarousel(track) {
    const slides = carouselSlides(track);
    const index = carouselIndex(track);
    slides.forEach(function (slide, i) {
      slide.classList.toggle('is-active', i === index);
    });
    const controls = track.parentElement && track.parentElement.querySelector('.bbcode-carousel__controls');
    if (!controls) {
      return;
    }
    Array.prototype.forEach.call(controls.querySelectorAll('.bbcode-carousel__dot'), function (dot, i) {
      dot.classList.toggle('active', i === index);
      if (i === index) {
        dot.setAttribute('aria-current', 'true');
      } else {
        dot.removeAttribute('aria-current');
      }
    });
    const counter = controls.querySelector('.bbcode-carousel__counter');
    if (counter) {
      counter.textContent = index + 1 + ' / ' + slides.length;
    }
  }

  function trackFrom(node) {
    return node && node.closest ? node.closest('.bbcode-carousel__track') : null;
  }

  function trackFromControl(node) {
    const carousel = node && node.closest ? node.closest('.bbcode-carousel') : null;
    return carousel ? carousel.querySelector('.bbcode-carousel__track') : null;
  }

  const scrollTimers = new WeakMap();

  document.addEventListener(
    'scroll',
    function (event) {
      const track = trackFrom(event.target);
      if (!track) {
        return;
      }
      const timer = scrollTimers.get(track);
      if (timer) {
        clearTimeout(timer);
      }
      scrollTimers.set(
        track,
        setTimeout(function () {
          scrollTimers.delete(track);
          syncCarousel(track);
        }, 120),
      );
    },
    true,
  );

  document.addEventListener('keydown', function (event) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') {
      return;
    }
    const track = trackFrom(event.target);
    if (!track) {
      return;
    }
    event.preventDefault();
    scrollToSlide(track, carouselIndex(track) + (event.key === 'ArrowRight' ? 1 : -1));
  });

  window.addEventListener('message', function (event) {
    const data = event.data || {};
    if (data.type === 'render' && typeof data.html === 'string') {
      const previous = window.scrollY;
      hideFootnoteTip();
      content.innerHTML = data.html;
      refreshToc();
      renderMath();
      window.scrollTo(0, Math.min(previous, document.body.scrollHeight));
    } else if (data.type === 'scrollToLine' && typeof data.line === 'number') {
      scrollToSourceLine(data.line);
    }
  });

  function blockForLine(line) {
    const nodes = content.querySelectorAll('[data-line]');
    let best = null;
    let bestLine = -Infinity;
    Array.prototype.forEach.call(nodes, function (node) {
      const value = parseInt(node.getAttribute('data-line'), 10);
      if (isNaN(value) || value > line) {
        return;
      }
      if (value >= bestLine) {
        best = node;
        bestLine = value;
      }
    });
    return best;
  }

  function scrollToSourceLine(line) {
    const target = blockForLine(line);
    if (!target) {
      return;
    }
    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    target.classList.remove('preview-sync-target');
    void target.offsetWidth;
    target.classList.add('preview-sync-target');
    setTimeout(function () {
      target.classList.remove('preview-sync-target');
    }, 1200);
  }

  function blockElementOf(target) {
    if (!target) {
      return null;
    }
    const direct = target.closest ? target.closest('[data-line]') : null;
    if (direct) {
      return direct;
    }
    const nodes = content.querySelectorAll('[data-line]');
    let previous = null;
    for (let i = 0; i < nodes.length; i += 1) {
      const node = nodes[i];
      if (node === target || node.contains(target)) {
        return node;
      }
      if (node.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_FOLLOWING) {
        previous = node;
      } else {
        break;
      }
    }
    return previous;
  }

  document.addEventListener('dblclick', function (event) {
    const target = event.target;
    if (!target || !target.closest) {
      return;
    }
    if (target.closest('.preview-toc, .preview-toc-toggle, .bbcode-carousel__controls, button')) {
      return;
    }
    const block = blockElementOf(target);
    if (!block) {
      return;
    }
    const line = parseInt(block.getAttribute('data-line'), 10);
    if (isNaN(line)) {
      return;
    }
    vscode.postMessage({ type: 'reveal', line: line });
  });

  document.addEventListener('click', function (event) {
    const target = event.target;
    const nav = target && target.closest ? target.closest('.bbcode-carousel__nav') : null;
    if (nav) {
      const track = trackFromControl(nav);
      if (track) {
        scrollToSlide(track, carouselIndex(track) + (nav.getAttribute('data-dir') === 'prev' ? -1 : 1));
      }
      return;
    }
    const dot = target && target.closest ? target.closest('.bbcode-carousel__dot') : null;
    if (dot) {
      const track = trackFromControl(dot);
      if (track) {
        scrollToSlide(track, parseInt(dot.getAttribute('data-index'), 10) || 0);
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
    const spoiler = target && target.closest ? target.closest('.spoiled, .spoiler') : null;
    if (spoiler) {
      spoiler.classList.toggle('revealed');
    }
  });
})();
