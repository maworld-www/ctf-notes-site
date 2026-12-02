// 轻量 Markdown 预览渲染器（仅供「本地导入」预览）
// 安全约定：
//  1) 源文里的原始 HTML 一律**转义成普通文本**，不参与解析、更不会执行；
//  2) 输出只包含本渲染器自己生成的标签，最终还要过一遍 `sanitizePreview()` 白名单净化；
//  3) 外站图片默认**不加载**，只渲染占位按钮，用户点击后才插入 <img>。
(function () {
  'use strict';

  const esc = (s) =>
    String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  /* ---------------- 白名单净化 ---------------- */
  const ALLOW_TAGS = new Set([
    'P', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TH', 'TD',
    'PRE', 'CODE', 'BLOCKQUOTE', 'ASIDE', 'SPAN', 'DIV', 'STRONG', 'EM', 'MARK', 'DEL', 'A', 'IMG',
    'FIGURE', 'FIGCAPTION', 'HR', 'BUTTON', 'KBD', 'BR', 'SUP', 'SUB', 'DETAILS', 'SUMMARY',
  ]);
  const ALLOW_ATTR = new Set([
    'class', 'href', 'src', 'alt', 'title', 'id', 'type', 'colspan', 'rowspan', 'loading',
    'target', 'rel', 'aria-expanded', 'aria-label', 'aria-hidden', 'role', 'tabindex',
  ]);
  const SAFE_URL = /^(https?:|mailto:|#|\/|\.\/|\.\.\/|assets\/|icons\/)|^(data:image\/|blob:)/i;

  function sanitizeNode(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT, null);
    const doomed = [];
    while (walker.nextNode()) {
      const el = walker.currentNode;
      if (!ALLOW_TAGS.has(el.tagName)) {
        // 不允许的标签（script/style/iframe/object/svg…）：整体丢弃
        doomed.push(el);
        continue;
      }
      [...el.attributes].forEach((attr) => {
        const name = attr.name.toLowerCase();
        const value = attr.value || '';
        if (name.startsWith('on')) {
          el.removeAttribute(attr.name);
          return;
        }
        if (!ALLOW_ATTR.has(name) && !name.startsWith('data-')) {
          el.removeAttribute(attr.name);
          return;
        }
        if ((name === 'href' || name === 'src') && !SAFE_URL.test(value.trim())) {
          el.removeAttribute(attr.name);
        }
      });
      if (el.tagName === 'A' && el.getAttribute('target') === '_blank') {
        el.setAttribute('rel', 'noopener noreferrer');
      }
    }
    doomed.forEach((el) => el.remove());
    return root;
  }

  /** 把 HTML 字符串净化后返回 DocumentFragment（用于安全插入） */
  function sanitizePreview(html) {
    const tpl = document.createElement('template');
    tpl.innerHTML = html;
    sanitizeNode(tpl.content);
    return tpl.content;
  }

  function slug(t) {
    return String(t)
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/[*_~`=]/g, '')
      .replace(/<[^>]+>/g, '')
      .replace(/[\\/:*?"<>|#%]/g, '')
      .replace(/[（）()]/g, '')
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 80) || 'section';
  }

  function splitFrontMatter(text) {
    if (!text.startsWith('---\n')) return { fm: null, body: text };
    const end = text.indexOf('\n---', 4);
    if (end < 0) return { fm: null, body: text };
    return { fm: text.slice(4, end), body: text.slice(text.indexOf('\n', end + 1) + 1) };
  }

  function math(tex, display) {
    if (window.katex && window.katex.renderToString) {
      try {
        return window.katex.renderToString(tex, { displayMode: display, throwOnError: false, strict: 'ignore' });
      } catch (e) {
        /* fallthrough */
      }
    }
    return '<code>' + esc(tex) + '</code>';
  }

  /* ---------------- 行内渲染 ---------------- */
  // 关键：先把「图片 / 链接 / 行内代码」抽成占位符 → 再整体转义（原始 HTML 变文本）→ 再拼回可信标记
  function makeInline(imgMap) {
    return function inline(text) {
      const slots = [];
      const keep = (html) => {
        slots.push(html);
        return '\u0000' + (slots.length - 1) + '\u0000';
      };

      let s = String(text);
      // 1) 行内代码
      s = s.replace(/`([^`]+)`/g, (_m, code) => keep('<code>' + esc(code) + '</code>'));
      // 2) 图片
      s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_m, alt, src) => {
        if (/^https?:/i.test(src)) {
          // 外站图片：默认不请求，只给占位按钮
          return keep(
            '<button type="button" class="remote-placeholder" data-src="' +
              esc(src) +
              '">外站图片：点击后加载（默认不请求）</button>',
          );
        }
        const name = decodeURIComponent(src).split('/').pop();
        const url = imgMap.get(name) || imgMap.get(decodeURIComponent(src));
        if (url) {
          return keep('<figure class="fig"><img src="' + esc(url) + '" alt="' + esc(alt) + '"></figure>');
        }
        return keep(
          '<div class="missing-asset"><strong>图片暂缺</strong><span>找不到 <code>' + esc(src) + '</code></span></div>',
        );
      });
      // 3) 链接
      s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, txt, href) => {
        if (/^https?:/i.test(href)) {
          return keep('<a href="' + esc(href) + '" target="_blank" rel="noopener noreferrer">' + esc(txt) + '↗</a>');
        }
        if (href.startsWith('#')) return keep('<a href="' + esc(href) + '">' + esc(txt) + '</a>');
        return keep('<a class="pending" title="预览中不跳转">' + esc(txt) + '<span class="pending-tag">预览不跳转</span></a>');
      });

      // 4) 剩下的全部当纯文本：原始 HTML 在这里被转义
      s = esc(s);

      // 5) 行内公式（内容已被转义，KaTeX 输出是可信标记）
      s = s.replace(/(?<![\\$])\$(?!\$)([^$\n]{1,200}?)\$(?!\$)/g, (m, tex) => {
        const tt = tex.trim();
        if (!tt || /^[A-Za-z]{1,4}\d{0,2}$/.test(tt) || !/[\\^_=]/.test(tt)) return m;
        return math(tt, false);
      });
      // 6) 强调类（在纯文本上做，输出自己的标签）
      s = s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
      s = s.replace(/(^|[^*\w])\*([^*\n]+)\*/g, '$1<em>$2</em>');
      s = s.replace(/==([^=\n]+)==/g, '<mark>$1</mark>');
      s = s.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
      // 7) 拼回占位符
      s = s.replace(/\u0000(\d+)\u0000/g, (_m, i) => slots[Number(i)]);
      return s;
    };
  }

  /* ---------------- 块级渲染 ---------------- */
  function render(md, opts) {
    opts = opts || {};
    const imgMap = opts.images || new Map();
    const inline = makeInline(imgMap);
    const { fm, body } = splitFrontMatter(String(md).replace(/\r\n/g, '\n'));
    let out = '';
    if (fm) {
      out +=
        '<aside class="callout c-info"><p class="callout-title">front matter（预览中作为文本展示）</p><pre class="code"><code>' +
        esc(fm) +
        '</code></pre></aside>';
    }

    const lines = body.split('\n');
    let i = 0;
    let firstH1 = true;

    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) {
        i += 1;
        continue;
      }
      const fence = line.match(/^(`{3,})\s*([^\s`]*)\s*$/);
      if (fence) {
        const close = new RegExp('^`{' + fence[1].length + ',}\\s*$');
        const buf = [];
        i += 1;
        while (i < lines.length && !close.test(lines[i])) {
          buf.push(lines[i]);
          i += 1;
        }
        i += 1;
        out +=
          '<div class="code-wrap"><div class="code-head"><span class="lang">' +
          esc(fence[2] || 'text') +
          '</span><span class="code-lines">' +
          buf.length +
          ' 行</span></div><pre class="code"><code>' +
          esc(buf.join('\n')) +
          '</code></pre></div>';
        continue;
      }
      if (/^\s*\$\$\s*$/.test(line)) {
        const buf = [];
        i += 1;
        while (i < lines.length && !/^\s*\$\$\s*$/.test(lines[i])) {
          buf.push(lines[i]);
          i += 1;
        }
        i += 1;
        out += '<div class="math-block">' + math(buf.join('\n'), true) + '</div>';
        continue;
      }
      const head = line.match(/^(#{1,6})\s+(.*)$/);
      if (head) {
        const lvl = Math.min(head[1].length + 1, 6);
        const id = slug(head[2]);
        out += '<h' + lvl + ' id="' + esc(id) + '">' + inline(head[2].trim()) + '</h' + lvl + '>';
        i += 1;
        continue;
      }
      if (/^ {0,3}(-{3,}|\*{3,})\s*$/.test(line)) {
        out += '<hr>';
        i += 1;
        continue;
      }
      if (line.includes('|') && i + 1 < lines.length && /^[\s|:-]+$/.test(lines[i + 1]) && lines[i + 1].includes('-')) {
        const cells = (r) => r.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
        const head2 = cells(line);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
          rows.push(cells(lines[i]));
          i += 1;
        }
        out +=
          '<div class="table-wrap"><table><thead><tr>' +
          head2.map((c) => '<th>' + inline(c) + '</th>').join('') +
          '</tr></thead><tbody>' +
          rows.map((r) => '<tr>' + r.map((c) => '<td>' + inline(c) + '</td>').join('') + '</tr>').join('') +
          '</tbody></table></div>';
        continue;
      }
      if (/^>\s?/.test(line)) {
        const buf = [];
        while (i < lines.length && /^>\s?/.test(lines[i])) {
          buf.push(lines[i].replace(/^>\s?/, ''));
          i += 1;
        }
        const c = buf[0] && buf[0].match(/^\[!(\w+)\]\s*(.*)$/);
        if (c) {
          out +=
            '<aside class="callout c-' + esc(c[1].toLowerCase()) + '"><p class="callout-title">' +
            inline(c[2] || c[1]) + '</p><div class="callout-body">' + render(buf.slice(1).join('\n'), opts) + '</div></aside>';
        } else {
          out += '<blockquote>' + render(buf.join('\n'), opts) + '</blockquote>';
        }
        continue;
      }
      if (/^\d+\.\s/.test(line)) {
        const items = [];
        while (i < lines.length && /^\d+\.\s/.test(lines[i])) {
          items.push(lines[i].replace(/^\d+\.\s/, ''));
          i += 1;
        }
        out += '<ol>' + items.map((t) => '<li>' + inline(t) + '</li>').join('') + '</ol>';
        continue;
      }
      if (/^[-*]\s/.test(line)) {
        const items = [];
        while (i < lines.length && /^[-*]\s/.test(lines[i])) {
          items.push(lines[i].replace(/^[-*]\s/, ''));
          i += 1;
        }
        out += '<ul>' + items.map((t) => '<li>' + inline(t) + '</li>').join('') + '</ul>';
        continue;
      }
      const buf = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !/^(#{1,6}\s|```|>\s?|\d+\.\s|[-*]\s|\$\$\s*$)/.test(lines[i]) &&
        !/^ {0,3}(-{3,}|\*{3,})\s*$/.test(lines[i])
      ) {
        buf.push(lines[i]);
        i += 1;
      }
      out += '<p>' + inline(buf.join(' ')) + '</p>';
    }
    return out;
  }

  window.renderMarkdownPreview = render;
  window.sanitizePreview = sanitizePreview;
  window.markdownPreviewHelpers = { slug: slug, splitFrontMatter: splitFrontMatter, escape: esc };
})();
