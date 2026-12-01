(function () {
  const vscode = acquireVsCodeApi();
  const bootstrap = window.__SHUIYUAN_EMOJI_PANEL__ || {};
  const tabs = document.getElementById('tabs');
  const search = document.getElementById('search');
  const searchClear = document.getElementById('search-clear');
  const title = document.getElementById('title');
  const subtitle = document.getElementById('subtitle');
  const clearButton = document.getElementById('clear');
  const grid = document.getElementById('grid');
  const status = document.getElementById('status');

  const state = {
    data: undefined,
    groupId: 'favorites',
    query: '',
    recent: [],
    hideDefaults: false,
  };
  let groups = [];
  let byName = new Map();
  let searchEntries = [];
  let renderTimer;

  function normalize(value) {
    return String(value || '')
      .toLowerCase()
      .replace(/[:_\-\s]+/g, '');
  }

  function uniqueEmojis(names) {
    const result = [];
    const seen = new Set();
    for (const name of names) {
      const emoji = byName.get(name);
      if (!emoji || seen.has(name)) {
        continue;
      }
      seen.add(name);
      result.push(emoji);
    }
    return result;
  }

  function favoriteEmojis() {
    const recent = uniqueEmojis(state.recent);
    if (recent.length > 0) {
      return recent;
    }
    if (state.hideDefaults) {
      return [];
    }
    return uniqueEmojis(state.data.defaults || []);
  }

  function init(data) {
    state.data = data;
    state.recent = Array.isArray(data.recent) ? data.recent : [];
    state.hideDefaults = Boolean(data.hideDefaults);
    search.disabled = false;

    groups = data.groups || [];
    byName = new Map();
    searchEntries = [];
    const seenSearch = new Set();
    let order = 0;

    for (const group of groups) {
      for (const emoji of group.emojis) {
        if (!byName.has(emoji.name)) {
          byName.set(emoji.name, emoji);
        }
        if (seenSearch.has(emoji.name)) {
          continue;
        }
        seenSearch.add(emoji.name);
        const aliases = (data.aliases && data.aliases[emoji.name]) || [];
        const aliasNorm = [];
        const fields = [
          emoji.name,
          emoji.name.replace(/_/g, ' '),
          normalize(emoji.name),
          group.label,
          normalize(group.label),
        ];
        for (const alias of aliases) {
          fields.push(alias, alias.replace(/_/g, ' '), normalize(alias));
          aliasNorm.push(normalize(alias));
        }
        searchEntries.push({
          emoji: emoji,
          order: order,
          nameLower: emoji.name.toLowerCase(),
          nameNorm: normalize(emoji.name),
          aliasNorm: aliasNorm,
          haystack: fields.join(' '),
        });
        order += 1;
      }
    }

    renderTabs();
    render();
    search.focus();
  }

  function renderTabs() {
    tabs.textContent = '';
    const items = [{ id: 'favorites', label: '常用', star: true }].concat(
      groups.map(function (group) {
        return { id: group.id, label: group.label, emoji: group.emojis[0] };
      }),
    );
    for (const item of items) {
      const tab = document.createElement('button');
      tab.type = 'button';
      tab.className = 'tab';
      tab.dataset.group = item.id;
      tab.title = item.label;
      tab.setAttribute('aria-label', item.label);
      if (item.id === state.groupId) {
        tab.classList.add('active');
        tab.setAttribute('aria-current', 'true');
      }
      if (item.star) {
        const star = document.createElement('span');
        star.className = 'star';
        star.textContent = '★';
        tab.appendChild(star);
      } else if (item.emoji) {
        const image = document.createElement('img');
        image.src = item.emoji.url;
        image.alt = '';
        image.loading = 'lazy';
        tab.appendChild(image);
      } else {
        const fallback = document.createElement('span');
        fallback.className = 'tab-fallback';
        fallback.textContent = item.label.slice(0, 1);
        tab.appendChild(fallback);
      }
      tab.addEventListener('click', function () {
        state.groupId = item.id;
        state.query = '';
        search.value = '';
        updateSearchClear();
        updateTabs();
        render();
        search.focus();
      });
      tabs.appendChild(tab);
    }
  }

  function updateTabs() {
    for (const tab of tabs.querySelectorAll('.tab')) {
      const active = tab.dataset.group === state.groupId && !state.query.trim();
      tab.classList.toggle('active', active);
      if (active) {
        tab.setAttribute('aria-current', 'true');
      } else {
        tab.removeAttribute('aria-current');
      }
    }
  }

  function updateSearchClear() {
    searchClear.hidden = !search.value;
  }

  function updateClearButton(visible) {
    clearButton.hidden = !visible;
  }

  function showStatus(message, retry) {
    grid.textContent = '';
    status.hidden = false;
    status.textContent = '';
    const text = document.createElement('div');
    text.textContent = message;
    status.appendChild(text);
    if (retry) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'status-button';
      button.textContent = '重试';
      button.addEventListener('click', function () {
        button.disabled = true;
        button.textContent = '正在重试…';
        vscode.postMessage({ type: 'retry' });
      });
      status.appendChild(button);
    }
  }

  function hideStatus() {
    status.hidden = true;
    status.textContent = '';
  }

  function renderEmojiGrid(emojis) {
    const fragment = document.createDocumentFragment();
    for (const emoji of emojis) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'emoji';
      button.title = ':' + emoji.name + ':';
      button.setAttribute('aria-label', ':' + emoji.name + ':');
      button.setAttribute('role', 'listitem');

      const image = document.createElement('img');
      image.src = emoji.url;
      image.alt = '';
      image.loading = 'lazy';
      image.decoding = 'async';
      image.draggable = false;
      image.addEventListener(
        'error',
        function () {
          image.remove();
          button.textContent = emoji.name.slice(0, 1).toUpperCase();
          button.classList.add('emoji-fallback');
        },
        { once: true },
      );
      button.appendChild(image);
      button.addEventListener('click', function () {
        button.classList.add('sent');
        setTimeout(function () {
          button.classList.remove('sent');
        }, 160);
        vscode.postMessage({ type: 'insert', name: emoji.name });
      });
      fragment.appendChild(button);
    }
    grid.textContent = '';
    grid.appendChild(fragment);
  }

  function renderGroup() {
    let group;
    if (state.groupId === 'favorites') {
      group = { id: 'favorites', label: '常用', emojis: favoriteEmojis() };
    } else {
      group = groups.find(function (item) {
        return item.id === state.groupId;
      });
    }
    if (!group) {
      state.groupId = 'favorites';
      group = { id: 'favorites', label: '常用', emojis: favoriteEmojis() };
    }
    title.textContent = group.label;
    subtitle.textContent = group.emojis.length + ' 个表情';
    updateClearButton(group.id === 'favorites' && group.emojis.length > 0);
    if (group.emojis.length === 0) {
      showStatus(group.id === 'favorites' ? '还没有常用表情，点选任意表情后会出现在这里。' : '这个分类暂无表情。');
      return;
    }
    hideStatus();
    renderEmojiGrid(group.emojis);
  }

  function searchEmojis(query) {
    const lower = query.trim().toLowerCase();
    const norm = normalize(query);
    const matches = [];
    for (const entry of searchEntries) {
      if (!entry.haystack.includes(lower) && (!norm || !entry.haystack.includes(norm))) {
        continue;
      }
      let score = 4;
      if (entry.nameLower === lower || (norm && entry.nameNorm === norm)) {
        score = 0;
      } else if (norm && entry.nameNorm.startsWith(norm)) {
        score = 1;
      } else if (norm && entry.aliasNorm.some((alias) => alias === norm)) {
        score = 2;
      } else if (norm && entry.aliasNorm.some((alias) => alias.startsWith(norm))) {
        score = 3;
      }
      matches.push({ entry: entry, score: score });
    }
    matches.sort(function (a, b) {
      return a.score - b.score || a.entry.order - b.entry.order;
    });
    return matches.map(function (item) {
      return item.entry.emoji;
    });
  }

  function renderSearch() {
    const query = state.query.trim();
    const results = searchEmojis(query);
    title.textContent = '搜索结果';
    subtitle.textContent = results.length + ' 个表情';
    updateClearButton(false);
    if (results.length === 0) {
      showStatus('没有找到与「' + query + '」匹配的表情。');
      return;
    }
    hideStatus();
    renderEmojiGrid(results);
  }

  function render() {
    if (!state.data) {
      return;
    }
    if (state.query.trim()) {
      renderSearch();
    } else {
      renderGroup();
    }
    updateTabs();
  }

  function scheduleRender() {
    if (renderTimer) {
      return;
    }
    renderTimer = requestAnimationFrame(function () {
      renderTimer = undefined;
      render();
    });
  }

  search.addEventListener('input', function () {
    state.query = search.value;
    updateSearchClear();
    scheduleRender();
  });

  searchClear.addEventListener('click', function () {
    search.value = '';
    state.query = '';
    updateSearchClear();
    render();
    search.focus();
  });

  search.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') {
      if (search.value) {
        event.preventDefault();
        search.value = '';
        state.query = '';
        updateSearchClear();
        render();
      }
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      const first = grid.querySelector('.emoji');
      if (first) {
        first.focus();
      }
      return;
    }
    if (event.key === 'Enter') {
      const first = grid.querySelector('.emoji');
      if (first) {
        event.preventDefault();
        first.click();
      }
    }
  });

  clearButton.addEventListener('click', function () {
    clearButton.disabled = true;
    vscode.postMessage({ type: 'clearRecent' });
  });

  window.addEventListener('message', function (event) {
    const message = event.data || {};
    if (message.type === 'focus') {
      search.focus();
      search.select();
      return;
    }
    if (message.type === 'recent') {
      state.recent = Array.isArray(message.recent) ? message.recent : [];
      state.hideDefaults = Boolean(message.hideDefaults);
      if (state.data) {
        clearButton.disabled = false;
        if (!state.query.trim() && state.groupId === 'favorites') {
          render();
        } else {
          updateClearButton(state.groupId === 'favorites' && favoriteEmojis().length > 0);
        }
      }
    }
  });

  if (bootstrap.data) {
    init(bootstrap.data);
  } else if (bootstrap.error) {
    search.disabled = true;
    showStatus(bootstrap.error, true);
  } else {
    search.disabled = true;
    showStatus('正在加载表情…', false);
  }
})();
