// 站点交互：代码复制与折叠、全文搜索与高亮、Ctrl+K 全局搜索、知识索引与速查筛选
(function () {
  'use strict';

  const escHtml = (s) =>
    String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  /* ================= 高亮 ================= */
  function markHit(el, query) {
    if (!query || !el) return;
    const rx = new RegExp(escRe(query), 'gi');
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        if (!n.nodeValue || !rx.test(n.nodeValue)) return NodeFilter.FILTER_REJECT;
        const p = n.parentElement;
        if (!p || p.closest('.katex, script, style, mark.hit')) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach((n) => {
      const frag = document.createDocumentFragment();
      let last = 0;
      const text = n.nodeValue;
      text.replace(rx, (m, off) => {
        frag.appendChild(document.createTextNode(text.slice(last, off)));
        const mark = document.createElement('mark');
        mark.className = 'hit';
        mark.textContent = m;
        frag.appendChild(mark);
        last = off + m.length;
        return m;
      });
      frag.appendChild(document.createTextNode(text.slice(last)));
      n.parentNode.replaceChild(frag, n);
    });
  }

  /* ================= 代码块：复制 / 折叠 ================= */
  function expandBlock(wrap, expand) {
    if (!wrap) return;
    const btn = wrap.querySelector('.toggle-btn');
    if (expand) {
      wrap.classList.remove('is-collapsed');
      wrap.dataset.collapsed = '0';
      if (btn) {
        btn.textContent = '收起';
        btn.setAttribute('aria-expanded', 'true');
      }
    } else {
      wrap.classList.add('is-collapsed');
      wrap.dataset.collapsed = '1';
      if (btn) {
        btn.textContent = '展开全部';
        btn.setAttribute('aria-expanded', 'false');
      }
    }
  }

  document.querySelectorAll('.code-wrap.code-long').forEach((wrap) => {
    wrap.classList.add('is-collapsed');
    wrap.dataset.collapsed = '1';
  });

  // 复制：优先 Clipboard API；某些环境（无焦点/无权限/无头浏览器）它可能既不 resolve 也不 reject，
  // 因此加 400ms 超时，超时或失败都回退到 execCommand，保证按钮一定有反馈。
  function legacyCopy(text) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand && document.execCommand('copy');
    } catch (e) {
      ok = false;
    }
    document.body.removeChild(ta);
    if (!ok) throw new Error('copy failed');
  }

  async function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        await Promise.race([
          navigator.clipboard.writeText(text),
          new Promise((_res, rej) => setTimeout(() => rej(new Error('clipboard timeout')), 1200)),
        ]);
        return; // 剪贴板写入明确成功
      } catch (e) {
        /* 被拒绝或不响应 -> 走回退 */
      }
    }
    legacyCopy(text); // 回退失败会 throw，最终显示「复制失败」
  }

  function flash(btn, ok) {
    const restore = btn.dataset.label || '复制';
    btn.dataset.label = restore;
    btn.textContent = ok ? '已复制' : '复制失败';
    btn.classList.toggle('is-ok', ok);
    btn.classList.toggle('is-fail', !ok);
    btn.disabled = false;
    btn.removeAttribute('aria-busy');
    setTimeout(() => {
      btn.textContent = restore;
      btn.classList.remove('is-ok', 'is-fail');
    }, 1400);
  }

  function setBusy(btn) {
    if (!btn.dataset.label) btn.dataset.label = btn.textContent.trim() || '复制';
    btn.textContent = '复制中…';
    btn.disabled = true;
    btn.setAttribute('aria-busy', 'true');
    btn.classList.remove('is-ok', 'is-fail');
  }

  document.addEventListener('click', (e) => {
    const copyBtn = e.target.closest && e.target.closest('.copy-btn');
    if (copyBtn) {
      let text = copyBtn.dataset.copytext;
      if (copyBtn.dataset.copy) {
        const wrap = document.getElementById(copyBtn.dataset.copy);
        const code = wrap && wrap.querySelector('pre.code code');
        text = code ? code.textContent : '';
      }
      if (!text) {
        // 没有可复制内容（目标元素缺失/为空）时明确失败，绝不谎报成功
        flash(copyBtn, false);
        return;
      }
      setBusy(copyBtn);
      copyText(text)
        .then(() => flash(copyBtn, true))
        .catch(() => flash(copyBtn, false));
      return;
    }
    const toggle = e.target.closest && e.target.closest('.toggle-btn');
    if (toggle) {
      const wrap = document.getElementById(toggle.dataset.toggle);
      if (wrap) expandBlock(wrap, wrap.classList.contains('is-collapsed'));
    }
  });

  document.addEventListener('keydown', (e) => {
    const zone = e.target.closest && e.target.closest('.drop-zone');
    if (zone && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      const input = document.getElementById('file-input');
      if (input) input.click();
    }
  });

  /* ================= 从搜索跳转：展开代码块 + 高亮 ================= */
  (function jumpHighlight() {
    const params = new URLSearchParams(location.search);
    const hl = params.get('hl');
    if (!hl) return;
    const hash = decodeURIComponent(location.hash.slice(1));
    const target = hash ? document.getElementById(hash) : null;
    if (target && target.classList.contains('code-wrap')) expandBlock(target, true);
    const scope = target || document.querySelector('.doc-body') || document.querySelector('main');
    markHit(scope, hl);
  })();

  /* ================= 索引加载 ================= */
  const indexInline = document.getElementById('search-index-inline');
  const indexUrlTag = document.getElementById('search-index-url');
  const indexUrl = indexUrlTag ? indexUrlTag.textContent.trim() : 'search-index.json';

  function loadIndex() {
    if (window.__siteIndexPromise) return window.__siteIndexPromise;
    window.__siteIndexPromise = fetch(indexUrl)
      .then((r) => {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .catch(() => {
        if (indexInline && indexInline.textContent.trim()) return JSON.parse(indexInline.textContent);
        throw new Error('索引加载失败：请通过本地预览服务器访问（不要直接双击 HTML）');
      });
    return window.__siteIndexPromise;
  }

  /* ================= 搜索：中文子串 + 代码精确匹配 ================= */
  function searchBody(index, q) {
    const t = q.trim();
    if (!t) return [];
    const low = t.toLowerCase();
    const terms = low.split(/\s+/).filter(Boolean);
    const out = [];
    for (const it of index) {
      let score = 0;
      const title = it.title.toLowerCase();
      const tags = (it.tags || []).join(' ').toLowerCase();
      const heads = (it.headings || []).join(' ').toLowerCase();
      const body = (it.text || '').toLowerCase();
      for (const term of terms) {
        if (title.includes(term)) score += 60;
        if (tags.includes(term)) score += 30;
        if (heads.includes(term)) score += 20;
        if (body.includes(term)) score += 10;
      }
      if (!score) continue;
      let where = '正文';
      let anchor = '';
      let snippet = '';
      const h = (it.headingItems || []).find((x) => x.text.toLowerCase().includes(low));
      const cb = (it.code || []).find((c) => c.text.toLowerCase().includes(low));
      if (h) {
        where = '章节 · ' + h.text;
        anchor = h.id;
      } else if (cb) {
        where = `代码块 · ${cb.lang}（${cb.lines} 行）`;
        anchor = cb.id;
      }
      const src = it.text || '';
      const at = src.toLowerCase().indexOf(low);
      if (at >= 0) snippet = (at > 40 ? '…' : '') + src.slice(Math.max(0, at - 40), at + 140) + '…';
      else if (cb) {
        const ci = cb.text.toLowerCase().indexOf(low);
        snippet = '…' + cb.text.slice(Math.max(0, ci - 40), ci + 120) + '…';
      }
      out.push({ it, score, where, snippet, anchor, query: t });
    }
    return out.sort((a, b) => b.score - a.score);
  }

  function searchCode(index, q) {
    if (!q.trim()) return [];
    const out = [];
    for (const it of index) {
      for (const c of it.code || []) {
        const at = c.text.indexOf(q);
        if (at < 0) continue;
        const lineNo = c.text.slice(0, at).split('\n').length;
        out.push({
          it,
          score: 1000,
          where: `代码块 · ${c.lang}（第 ${lineNo} 行 / 共 ${c.lines} 行）`,
          snippet: c.text.slice(Math.max(0, at - 60), at + 120),
          anchor: c.id,
          query: q,
        });
      }
    }
    return out;
  }

  function resultHref(r) {
    const base = r.it.url;
    const qs = '?' + new URLSearchParams({ hl: r.query }).toString();
    return base + qs + (r.anchor ? '#' + r.anchor : '');
  }

  function renderResults(container, statusEl, results, mode, q) {
    if (!results.length) {
      container.innerHTML = '';
      statusEl.textContent = q ? `没有匹配「${q}」的结果。` : '输入关键词开始搜索。';
      return;
    }
    statusEl.textContent = `共 ${results.length} 条结果${mode === 'code' ? '（代码精确匹配）' : ''}`;
    container.innerHTML = results
      .map(
        (r) => `<article class="result">
  <p class="result-meta">${escHtml((r.it.kind === 'writeup' ? '题解' : '知识笔记') + (r.it.category ? ' · ' + r.it.category : ''))}</p>
  <h3><a href="${escHtml(resultHref(r))}">${escHtml(r.it.title)}</a></h3>
  <p class="result-meta">${escHtml(r.where)}</p>
  <p class="small result-snippet">${escHtml(r.snippet)}</p>
</article>`,
      )
      .join('');
  }

  const form = document.getElementById('search-form');
  const input = document.getElementById('q');
  const status = document.getElementById('search-status');
  const resultsEl = document.getElementById('search-results');

  if (form && resultsEl && status) {
    const params = new URLSearchParams(location.search);
    const initialQ = params.get('q') || params.get('hl') || '';
    const initialMode = params.get('mode') === 'code' ? 'code' : 'body';
    const radios = [...form.querySelectorAll('input[name="mode"]')];
    radios.forEach((r) => {
      r.checked = r.value === initialMode;
    });
    const currentMode = () => (radios.find((r) => r.checked) || { value: 'body' }).value;

    const show = (index) => {
      const q = input.value;
      const mode = currentMode();
      const res = mode === 'code' ? searchCode(index, q) : searchBody(index, q);
      renderResults(resultsEl, status, res, mode, q);
    };

    loadIndex()
      .then((index) => {
        window.__siteIndex = index;
        if (initialQ) input.value = initialQ;
        if (initialQ) show(index);
        else status.textContent = '输入关键词开始搜索（中文子串匹配），或切换到「代码精确匹配」。';
      })
      .catch((err) => {
        status.textContent = err.message;
      });

    const run = () => loadIndex().then(show).catch((e) => (status.textContent = e.message));

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      run();
      const url = new URL(location.href);
      if (input.value.trim()) url.searchParams.set('q', input.value.trim());
      else url.searchParams.delete('q');
      if (currentMode() === 'code') url.searchParams.set('mode', 'code');
      else url.searchParams.delete('mode');
      history.replaceState(null, '', url);
    });
    radios.forEach((r) => r.addEventListener('change', run));
    input.addEventListener('input', () => {
      if (input.value.length >= 2) run();
    });
  }

  /* ================= Ctrl+K / ⌘K ================= */
  (function commandPalette() {
    let overlay = null;
    let inputEl = null;
    let listEl = null;

    function build() {
      overlay = document.createElement('div');
      overlay.className = 'palette-overlay';
      overlay.hidden = true;
      overlay.innerHTML =
        '<div class="palette" role="dialog" aria-modal="true" aria-label="全站搜索">' +
        '<label class="sr-only" for="palette-input">搜索</label>' +
        '<input id="palette-input" type="search" placeholder="搜索标题 / 标签 / 章节 / 正文…（Enter 打开第一条，Esc 关闭）" autocomplete="off">' +
        '<div class="palette-hint muted small">Ctrl/⌘+K 打开 · Esc 关闭 · 精确搜代码请用 <a href="search.html?mode=code">搜索页</a></div>' +
        '<div class="palette-results" id="palette-results"></div>' +
        '</div>';
      document.body.appendChild(overlay);
      inputEl = overlay.querySelector('#palette-input');
      listEl = overlay.querySelector('#palette-results');
      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) close();
      });
      inputEl.addEventListener('input', () => {
        loadIndex()
          .then((index) => {
            const q = inputEl.value.trim();
            if (!q) {
              listEl.innerHTML = '';
              return;
            }
            const res = searchBody(index, q).slice(0, 8);
            listEl.innerHTML = res.length
              ? res
                  .map(
                    (r) =>
                      `<a class="palette-item" href="${escHtml(resultHref(r))}"><span class="palette-title">${escHtml(
                        r.it.title,
                      )}</span><span class="palette-where muted small">${escHtml(r.where)}</span></a>`,
                  )
                  .join('')
              : '<p class="muted small" style="padding:.6rem">没有匹配结果</p>';
          })
          .catch((err) => {
            listEl.innerHTML = `<p class="muted small" style="padding:.6rem">${escHtml(err.message)}</p>`;
          });
      });
      inputEl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          const first = listEl.querySelector('a');
          if (first) location.href = first.getAttribute('href');
        }
      });
    }

    function open() {
      if (!overlay) build();
      overlay.hidden = false;
      document.body.classList.add('palette-open');
      inputEl.value = '';
      listEl.innerHTML = '';
      inputEl.focus();
    }
    function close() {
      if (!overlay) return;
      overlay.hidden = true;
      document.body.classList.remove('palette-open');
    }
    window.__openSiteSearch = open;
    window.__closeSiteSearch = close;

    document.addEventListener('keydown', (e) => {
      const k = (e.key || '').toLowerCase();
      if ((e.ctrlKey || e.metaKey) && k === 'k') {
        e.preventDefault();
        if (overlay && !overlay.hidden) close();
        else open();
        return;
      }
      if (e.key === 'Escape' && overlay && !overlay.hidden) {
        e.preventDefault();
        close();
      }
    });
  })();

  /* ================= 知识索引筛选 ================= */
  const catalogList = document.getElementById('catalog-list');
  if (catalogList) {
    const state = { category: '', kind: '', event: '', tag: '' };
    const countEl = document.getElementById('catalog-count');
    const emptyEl = document.getElementById('catalog-empty');
    const items = [...catalogList.querySelectorAll('.catalog-item')];

    function apply() {
      let shown = 0;
      items.forEach((el) => {
        const tags = (el.dataset.tags || '').split('|').filter(Boolean);
        const ok =
          (!state.category || el.dataset.category === state.category) &&
          (!state.kind || el.dataset.kind === state.kind) &&
          (!state.event || el.dataset.event === state.event) &&
          (!state.tag || tags.includes(state.tag));
        el.hidden = !ok;
        if (ok) shown += 1;
      });
      countEl.textContent = `共 ${shown} 条` + (shown !== items.length ? `（已筛选，全部 ${items.length} 条）` : '');
      emptyEl.hidden = shown !== 0;
    }

    document.querySelectorAll('.filters .chip-btn[data-group]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const group = btn.dataset.group;
        state[group] = btn.dataset.value;
        document.querySelectorAll(`.filters .chip-btn[data-group="${group}"]`).forEach((b) => {
          const on = b === btn;
          b.classList.toggle('on', on);
          b.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        apply();
      });
    });
    apply();
  }

  /* ================= 速查筛选 ================= */
  const cheatBody = document.getElementById('cheat-body');
  if (cheatBody) {
    const rows = [...cheatBody.querySelectorAll('tr')];
    const countEl = document.getElementById('cheat-count');
    const emptyEl = document.getElementById('cheat-empty');
    const qEl = document.getElementById('cheat-q');
    const state = { tool: '', env: '' };

    function apply() {
      const q = (qEl.value || '').trim().toLowerCase();
      let shown = 0;
      rows.forEach((tr) => {
        const ok =
          (!state.tool || tr.dataset.tool === state.tool) &&
          (!state.env || tr.dataset.env === state.env) &&
          (!q || (tr.dataset.text || '').includes(q));
        tr.hidden = !ok;
        if (ok) shown += 1;
      });
      countEl.textContent = `共 ${shown} 条` + (shown !== rows.length ? `（全部 ${rows.length} 条）` : '');
      emptyEl.hidden = shown !== 0;
    }

    document.querySelectorAll('[data-cheat-tool]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.tool = btn.dataset.cheatTool;
        document.querySelectorAll('[data-cheat-tool]').forEach((b) => {
          const on = b === btn;
          b.classList.toggle('on', on);
          b.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        apply();
      });
    });
    document.querySelectorAll('[data-cheat-env]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.env = btn.dataset.cheatEnv;
        document.querySelectorAll('[data-cheat-env]').forEach((b) => {
          const on = b === btn;
          b.classList.toggle('on', on);
          b.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        apply();
      });
    });
    qEl.addEventListener('input', apply);
    apply();
  }

  /* ================= 目录高亮 ================= */
  const tocLinks = Array.from(document.querySelectorAll('.toc a[href^="#"]'));
  if (tocLinks.length && 'IntersectionObserver' in window) {
    const map = new Map();
    tocLinks.forEach((a) => {
      const el = document.getElementById(a.getAttribute('href').slice(1));
      if (el) map.set(el, a);
    });
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((en) => {
          const a = map.get(en.target);
          if (en.isIntersecting) {
            tocLinks.forEach((x) => x.classList.remove('active'));
            a.classList.add('active');
          }
        });
      },
      { rootMargin: '-80px 0px -70% 0px', threshold: 0 },
    );
    map.forEach((_a, el) => io.observe(el));
  }
})();
