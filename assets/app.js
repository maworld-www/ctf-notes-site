// 站点交互：静态索引搜索 + 目录高亮
(function () {
  'use strict';

  /* ---------------- 搜索 ---------------- */
  const form = document.getElementById('search-form');
  const input = document.getElementById('q');
  const status = document.getElementById('search-status');
  const results = document.getElementById('search-results');
  const urlTag = document.getElementById('search-index-url');

  const escHtml = (s) =>
    String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  function highlight(text, q) {
    const safe = escHtml(text);
    if (!q) return safe;
    const terms = q.split(/\s+/).filter(Boolean).map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    if (!terms.length) return safe;
    return safe.replace(new RegExp('(' + terms.join('|') + ')', 'gi'), '<mark>$1</mark>');
  }

  function snippet(text, q) {
    if (!text) return '';
    if (!q) return text.slice(0, 120);
    const idx = text.toLowerCase().indexOf(q.toLowerCase());
    if (idx < 0) return text.slice(0, 120);
    const start = Math.max(0, idx - 40);
    return (start > 0 ? '…' : '') + text.slice(start, start + 150) + '…';
  }

  function render(items, q, tag) {
    if (!items.length) {
      results.innerHTML = '';
      status.textContent = q || tag ? `没有匹配「${tag ? '#' + tag : q}」的结果。` : '输入关键词开始搜索。';
      return;
    }
    status.textContent = `共 ${items.length} 条结果${q ? `，关键词「${q}」` : ''}${tag ? `，标签 #${tag}` : ''}。`;
    results.innerHTML = items
      .map((it) => {
        const meta = [it.kind === 'writeup' ? '题解' : '笔记', it.event, it.category]
          .filter(Boolean)
          .join(' · ');
        const heading = (it.headings || []).find((h) => q && h.toLowerCase().includes(q.toLowerCase()));
        const tags = (it.tags || []).map((t) => '#' + t).join(' ');
        return `<article class="result">
  <p class="result-meta">${escHtml(meta)}</p>
  <h3><a href="${escHtml(it.url)}">${highlight(it.title, q)}</a></h3>
  ${it.subtitle ? `<p>${highlight(it.subtitle, q)}</p>` : ''}
  ${heading ? `<p class="result-meta">命中小节：${highlight(heading, q)}</p>` : ''}
  <p class="small">${highlight(snippet(it.text, q), q)}</p>
  <p class="result-meta">${escHtml(tags)}</p>
</article>`;
      })
      .join('');
  }

  function score(item, terms) {
    let s = 0;
    const title = item.title.toLowerCase();
    const tags = (item.tags || []).join(' ').toLowerCase();
    const heads = (item.headings || []).join(' ').toLowerCase();
    const body = (item.text || '').toLowerCase();
    for (const t of terms) {
      if (title.includes(t)) s += 40;
      if (tags.includes(t)) s += 22;
      if (heads.includes(t)) s += 14;
      if (body.includes(t)) s += 6;
    }
    return s;
  }

  if (form && results && status) {
    let INDEX = [];
    const params = new URLSearchParams(location.search);
    const initialQ = params.get('q') || '';
    const initialTag = params.get('tag') || '';

    const apply = () => {
      const q = (input.value || '').trim();
      const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
      let items = INDEX;
      if (initialTag) {
        items = items.filter((it) => (it.tags || []).some((t) => t.toLowerCase() === initialTag.toLowerCase()));
      }
      if (terms.length) {
        items = items
          .map((it) => ({ it, s: score(it, terms) }))
          .filter((x) => x.s > 0)
          .sort((a, b) => b.s - a.s)
          .map((x) => x.it);
      }
      render(items, q, initialTag);
    };

    const indexUrl = urlTag ? urlTag.textContent.trim() : 'search-index.json';
    const inlineTag = document.getElementById('search-index-inline');

    const useIndex = (data, how) => {
      INDEX = data;
      if (initialQ) input.value = initialQ;
      apply();
      if (how === 'inline') status.dataset.source = 'inline';
    };

    fetch(indexUrl)
      .then((r) => {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then((data) => useIndex(data, 'fetch'))
      .catch((err) => {
        // file:// 直接打开时 fetch 会被拦，退回构建时内联的索引
        if (inlineTag && inlineTag.textContent.trim()) {
          try {
            useIndex(JSON.parse(inlineTag.textContent), 'inline');
            return;
          } catch (e2) {
            /* 落到下面的报错 */
          }
        }
        status.textContent = '索引加载失败（请通过本地预览服务器访问，而不是直接双击 HTML）：' + err.message;
      });

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      apply();
      const url = new URL(location.href);
      if (input.value.trim()) url.searchParams.set('q', input.value.trim());
      else url.searchParams.delete('q');
      history.replaceState(null, '', url);
    });
    input.addEventListener('input', apply);
  }

  /* ---------------- 目录高亮 ---------------- */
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
          if (!a) return;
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
