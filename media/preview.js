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
      content.innerHTML = data.html;
      renderMath();
      window.scrollTo(0, Math.min(previous, document.body.scrollHeight));
    }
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
    const spoiler = target && target.closest ? target.closest('.spoiler') : null;
    if (spoiler) {
      spoiler.classList.toggle('revealed');
    }
  });
})();
