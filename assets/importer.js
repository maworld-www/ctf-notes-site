// 本地导入：队列 / 预览 / 查重 / 草稿（localStorage）/ 导出 / 待审清单
// 约束：不发送任何文件；草稿只在本机浏览器；不进入公开搜索索引。
(function () {
  'use strict';
  const CONF = JSON.parse(document.getElementById('import-config').textContent || '{}');
  const STORE_KEY = 'ctf-notes-site.drafts.v1';
  const LAST_KEY = 'ctf-notes-site.lastDraft';
  const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

  const $ = (id) => document.getElementById(id);
  const esc = (s) =>
    String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  const state = {
    queue: [], // {name, kind:'md'|'img'|'unsupported', size, text?, dataUrl?}
    current: null, // 正在编辑的草稿
    drafts: [],
  };

  /* ---------------- 工具 ---------------- */
  async function sha256(text) {
    const buf = new TextEncoder().encode(text);
    if (window.crypto && window.crypto.subtle) {
      const d = await window.crypto.subtle.digest('SHA-256', buf);
      return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
    }
    // 后备：简单校验和（仅用于粗略查重）
    let h1 = 0x811c9dc5;
    for (let i = 0; i < buf.length; i += 1) {
      h1 ^= buf[i];
      h1 = (h1 * 0x01000193) >>> 0;
    }
    return 'FNV' + h1.toString(16).toUpperCase();
  }

  const readText = (file) => file.text ? file.text() : new Promise((res) => {
    const fr = new FileReader();
    fr.onload = () => res(String(fr.result));
    fr.readAsText(file, 'utf-8');
  });
  const readDataUrl = (file) => new Promise((res) => {
    const fr = new FileReader();
    fr.onload = () => res(String(fr.result));
    fr.readAsDataURL(file);
  });

  const IMG_RE = /\.(png|jpe?g|webp|gif)$/i;
  const MD_RE = /\.(md|markdown)$/i;

  function imageRefs(md) {
    const out = [];
    const re = /!\[[^\]]*\]\(([^)\s]+)\)/g;
    let m;
    while ((m = re.exec(md))) {
      const ref = m[1];
      if (/^https?:/i.test(ref)) continue;
      out.push(ref);
    }
    return [...new Set(out)];
  }

  function mdLinks(md) {
    const out = [];
    const re = /(?<!!)\[[^\]]*\]\(([^)\s]+)\)/g;
    let m;
    while ((m = re.exec(md))) {
      const ref = m[1];
      if (/^(https?:|#|mailto:)/i.test(ref)) continue;
      out.push(ref);
    }
    return [...new Set(out)];
  }

  const PRIVACY = [
    [/[A-Za-z]:\\Users\\[^\\\s"']+/, 'Windows 用户目录绝对路径'],
    [/\b29674\b/, '疑似本机用户名'],
    [/\/home\/(?!<user>)(?!user\b)[A-Za-z0-9_.-]+/, 'Linux 家目录具体路径'],
    [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/, '邮箱地址'],
    [/ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9]{20,}/, '疑似访问令牌'],
    [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, '私钥块'],
  ];

  function privacyItems(md) {
    const hits = [];
    md.split('\n').forEach((line, idx) => {
      PRIVACY.forEach(([rx, label]) => {
        if (rx.test(line)) hits.push({ line: idx + 1, label });
      });
    });
    return hits;
  }

  /** 检测正文里的原始 HTML（预览会按文本显示，但审阅时需要知道存在） */
  function rawHtmlItems(md) {
    const hits = [];
    md.split('\n').forEach((line, idx) => {
      const tags = [...line.matchAll(/<\/?([a-zA-Z][\w-]*)[^>]*>/g)].map((m) => m[0].slice(0, 48));
      if (tags.length) hits.push({ line: idx + 1, tags });
    });
    return hits;
  }
  function draftsLoad() {
    try {
      state.drafts = JSON.parse(localStorage.getItem(STORE_KEY) || '[]');
    } catch (e) {
      state.drafts = [];
    }
    return state.drafts;
  }

  function draftsSave() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(state.drafts));
      return true;
    } catch (e) {
      setStatus('保存失败：浏览器本地存储空间不足（' + (e.name || 'Error') + '）。请先清理旧草稿或换更小的图片。');
      return false;
    }
  }

  function setStatus(msg) {
    $('import-status').textContent = msg;
  }

  /* ---------------- 文件读入 ---------------- */
  async function intake(fileList) {
    const files = [...fileList];
    setStatus(`正在读取 ${files.length} 个文件…`);
    for (const f of files) {
      if (MD_RE.test(f.name)) {
        if (f.size > 4 * 1024 * 1024) {
          state.queue.push({ name: f.name, kind: 'unsupported', size: f.size, reason: 'Markdown 超过 4 MB' });
          continue;
        }
        state.queue.push({ name: f.name, kind: 'md', size: f.size, text: await readText(f) });
      } else if (IMG_RE.test(f.name)) {
        if (f.size > MAX_IMAGE_BYTES) {
          state.queue.push({ name: f.name, kind: 'unsupported', size: f.size, reason: '图片超过 4 MB' });
          continue;
        }
        state.queue.push({ name: f.name, kind: 'img', size: f.size, dataUrl: await readDataUrl(f) });
      } else {
        state.queue.push({ name: f.name, kind: 'unsupported', size: f.size, reason: '暂不支持该格式（仅 .md 与常见图片）' });
      }
    }
    renderQueue();
    const md = state.queue.find((q) => q.kind === 'md');
    if (md) await prepareDraft(md.text, md.name);
    else setStatus('请同时导入一个 .md 文件（配图会一起带入）。');
  }

  function renderQueue() {
    const el = $('import-queue');
    if (!state.queue.length) {
      el.innerHTML = '';
      return;
    }
    el.innerHTML = state.queue
      .map(
        (q) => `<li class="queue-item q-${q.kind}">
      <span class="q-name">${esc(q.name)}</span>
      <span class="q-size muted small">${(q.size / 1024).toFixed(1)} KB</span>
      <span class="q-kind chip chip-ghost">${q.kind === 'md' ? 'Markdown' : q.kind === 'img' ? '图片' : '跳过'}</span>
      ${q.reason ? `<span class="pending-tag">${esc(q.reason)}</span>` : ''}
    </li>`,
      )
      .join('');
    const skipped = state.queue.filter((q) => q.kind === 'unsupported').length;
    setStatus(
      `队列：Markdown ${state.queue.filter((q) => q.kind === 'md').length} 个，图片 ${state.queue.filter((q) => q.kind === 'img').length} 张` +
        (skipped ? `，${skipped} 个文件被跳过（见列表）` : ''),
    );
  }

  /* ---------------- 草稿准备与预览 ---------------- */
  async function prepareDraft(mdText, fileName) {
    const md = mdText.replace(/\r\n/g, '\n');
    const hash = await sha256(md.trim());
    const refs = imageRefs(md);
    const imgs = state.queue.filter((q) => q.kind === 'img');
    const imgMap = new Map();
    imgs.forEach((q) => imgMap.set(q.name, q.dataUrl));
    const missing = refs.filter((r) => !imgMap.get(decodeURIComponent(r).split('/').pop()));

    const h1 = (md.match(/^#\s+(.*)$/m) || [])[1] || fileName.replace(/\.(md|markdown)$/i, '');
    const title = h1.replace(/[*_`]/g, '').replace(/\s*题解\s*$/, '').trim();

    const dupExact = CONF.existing.find((d) => d.hash === hash);
    const dupName = CONF.existing.find((d) => d.title.trim() === title);
    const dupDraft = state.drafts.find((d) => d.hash === hash);

    const issues = [];
    if (missing.length) issues.push({ type: 'img', text: `缺少配图 ${missing.length} 张：${missing.join('、')}` });
    const linkRefs = mdLinks(md).filter((r) => /\.md$/i.test(r.split('#')[0]));
    const existingTitles = new Set(CONF.existing.map((d) => d.title));
    const brokenLinks = linkRefs.filter((r) => {
      const base = decodeURIComponent(r.split('#')[0]).split('/').pop().replace(/\.md$/i, '');
      return ![...existingTitles].some((t) => t.includes(base));
    });
    if (brokenLinks.length) issues.push({ type: 'link', text: `以下 .md 链接在站内找不到对应文章：${brokenLinks.join('、')}` });
    const priv = privacyItems(md);
    if (priv.length) issues.push({ type: 'privacy', text: `隐私待处理 ${priv.length} 处（行号见下）` });
    const rawHtml = rawHtmlItems(md);
    if (rawHtml.length) {
      issues.push({
        type: 'html',
        text: `正文含原始 HTML ${rawHtml.length} 处（预览中按普通文本显示、不会执行；发布前建议改写为标准 Markdown）`,
      });
    }

    state.current = {
      // 若本地已存在同哈希草稿，复用它的 id，避免「同一内容出现两条草稿 / 清理对不上」
      id: dupDraft ? dupDraft.id : hash.slice(0, 12) + '-' + Date.now().toString(36),
      fileName,
      title: dupDraft && dupDraft.title ? dupDraft.title : title,
      category: dupDraft ? dupDraft.category || '' : '',
      event: dupDraft ? dupDraft.event || '' : '',
      tags: dupDraft ? dupDraft.tags || '' : '',
      source: dupDraft ? dupDraft.source || '' : '',
      mdText: md,
      images: imgs.map((q) => ({ name: q.name, dataUrl: q.dataUrl })),
      hash,
      issues,
      privacy: priv,
      rawHtml,
      missing,
      brokenLinks,
      dupExact: dupExact || null,
      dupName: dupName || null,
      dupDraft: dupDraft || null,
      createdAt: new Date().toISOString(),
    };
    renderPreview();
  }

  function renderPreview() {
    const c = state.current;
    if (!c) return;
    $('preview-panel').hidden = false;
    $('f-title').value = c.title;
    $('f-category').value = c.category || '';
    $('f-event').value = c.event || '';
    $('f-tags').value = c.tags || '';
    $('f-source').value = c.source || '';

    const imgMap = new Map(c.images.map((i) => [i.name, i.dataUrl]));
    // 只插入「渲染器自己生成 + 白名单净化」过的标记；源文里的原始 HTML 已在渲染时转义成文本
    const host = $('preview-body');
    if (window.renderMarkdownPreview && window.sanitizePreview) {
      const html = window.renderMarkdownPreview(c.mdText, { images: imgMap });
      host.replaceChildren(window.sanitizePreview(html));
    } else {
      host.replaceChildren();
      const warn = document.createElement('p');
      warn.className = 'muted';
      warn.textContent = '预览渲染器未加载';
      host.appendChild(warn);
    }
    // 外站图片：默认不请求，用户点击占位按钮后才插入 <img>
    host.querySelectorAll('.remote-placeholder').forEach((btn) => {
      const load = () => {
        const src = btn.getAttribute('data-src') || '';
        if (!/^https?:/i.test(src)) return;
        const fig = document.createElement('figure');
        fig.className = 'fig fig-remote';
        const img = document.createElement('img');
        img.src = src;
        img.alt = '外站图片（用户主动加载）';
        img.loading = 'lazy';
        const cap = document.createElement('figcaption');
        cap.textContent = src;
        fig.appendChild(img);
        fig.appendChild(cap);
        btn.replaceWith(fig);
      };
      btn.addEventListener('click', load);
      btn.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          load();
        }
      });
    });

    const items = [];
    if (c.dupExact) items.push(`<li class="issue-dup">内容哈希与站内已有文章 <a href="${esc(c.dupExact.url)}">${esc(c.dupExact.title)}</a> 完全相同 → 判定为<strong>完全重复</strong>，默认不新建。</li>`);
    if (c.dupName) items.push(`<li class="issue-dup">标题与站内 <a href="${esc(c.dupName.url)}">${esc(c.dupName.title)}</a> 相同${c.dupExact ? '' : '但内容不同'} → 请选择「保留为独立稿」或「更新原稿」。</li>`);
    if (c.dupDraft) items.push(`<li class="issue-dup">与本地草稿「${esc(c.dupDraft.title)}」内容相同（哈希一致）。</li>`);
    c.issues.forEach((it) => items.push(`<li class="issue-${it.type}">${esc(it.text)}</li>`));
    $('preview-issues').innerHTML = items.length
      ? `<ul class="issue-list">${items.join('')}</ul>`
      : '<p class="muted small">未发现缺图、断链或隐私命中。</p>';

    if (c.dupName && !c.dupExact) {
      const diffHtml = simpleDiff(c.dupName.title, c.mdText);
      $('preview-issues').insertAdjacentHTML(
        'beforeend',
        `<div class="diff-box"><p class="small muted">与同名文章的差异（仅对比站内已发布版本的行数与体量，完整 diff 请导出后比对）：</p>${diffHtml}</div>`,
      );
    }
  }

  function simpleDiff(title, md) {
    const target = CONF.existing.find((d) => d.title.trim() === title.trim());
    const newLines = md.split('\n').length;
    return `<ul class="small">
      <li>站内版本：<strong>${esc(target ? target.slug : '?')}</strong>（sha256 前缀 ${esc((target && target.hash ? target.hash : '').slice(0, 12))}）</li>
      <li>本次文件：<strong>${newLines}</strong> 行，sha256 前缀 <strong>${esc(state.current.hash.slice(0, 12))}</strong></li>
      <li>结论：内容不同（否则会按「完全重复」处理）。</li>
    </ul>`;
  }

  /* ---------------- 草稿列表 ---------------- */
  function renderDrafts() {
    const el = $('draft-list');
    if (!state.drafts.length) {
      el.innerHTML = '<p class="muted small">还没有草稿。导入一个 .md 后点「保存草稿」。</p>';
      return;
    }
    el.innerHTML = state.drafts
      .map(
        (d) => `<article class="draft-item">
      <h3>${esc(d.title)}</h3>
      <p class="muted small">${esc(d.fileName)} · ${d.mdText.split('\n').length} 行 · 图片 ${d.images.length} 张 · 保存于 ${esc(
          (d.updatedAt || d.createdAt || '').slice(0, 16).replace('T', ' '),
        )}</p>
      <p class="row-actions">
        <button class="btn btn-mini" type="button" data-draft-open="${esc(d.id)}">打开</button>
        <button class="btn btn-mini" type="button" data-draft-export="${esc(d.id)}">导出</button>
        <button class="btn btn-mini btn-ghost" type="button" data-draft-delete="${esc(d.id)}">清理</button>
      </p>
    </article>`,
      )
      .join('');
  }

  function download(name, content, mime) {
    const blob = content instanceof Blob ? content : new Blob([content], { type: mime || 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      URL.revokeObjectURL(a.href);
      a.remove();
    }, 1500);
  }

  function dataUrlToBlob(dataUrl) {
    const [head, b64] = dataUrl.split(',');
    const mime = (head.match(/:(.*?);/) || [])[1] || 'application/octet-stream';
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: mime });
  }

  async function exportDraft(d, checklistOnly) {
    const safe = (d.title || 'draft').replace(/[\\/:*?"<>|\s]+/g, '-').slice(0, 60);
    download(`${safe}.md`, d.mdText, 'text/markdown;charset=utf-8');
    d.images.forEach((img, idx) => {
      setTimeout(() => download(`图片/${img.name}`, dataUrlToBlob(img.dataUrl), 'application/octet-stream'), 200 * (idx + 1));
    });
    if (checklistOnly) {
      download(`${safe}-待审清单.md`, buildChecklist(d), 'text/markdown;charset=utf-8');
    }
    setStatus(`已导出「${d.title}」：Markdown 1 个、图片 ${d.images.length} 张${checklistOnly ? '、待审清单 1 个' : ''}。`);
  }

  function buildChecklist(d) {
    const lines = [];
    lines.push(`# 待审清单 · ${d.title}`);
    lines.push('');
    lines.push(`- 来源文件：\`${d.fileName}\``);
    lines.push(`- 内容哈希：\`${d.hash}\``);
    lines.push(`- 正文规模：${d.mdText.length} 字符 / ${d.mdText.split('\n').length} 行`);
    lines.push(`- 拟归入方向：${d.category || '待确认'}；赛事：${d.event || '（不属赛事）'}；标签：${d.tags || '待确认'}；来源说明：${d.source || '待确认'}`);
    lines.push('');
    lines.push('## 1. 正文');
    lines.push('');
    lines.push('- [ ] 标题、方向、赛事、标签、来源已确认');
    lines.push('- [ ] 正文、推导与示例保留原话（未改写）');
    lines.push(`- [ ] 一级标题：${(d.mdText.match(/^#\s+(.*)$/m) || [])[1] || '（无）'}`);
    lines.push('');
    lines.push('## 2. 图片');
    lines.push('');
    if (d.images.length) d.images.forEach((i) => lines.push(`- [ ] \`${i.name}\`（${Math.round((i.dataUrl.length * 3) / 4 / 1024)} KB）已确认可公开`));
    else lines.push('- 无本地图片');
    if (d.missing.length) {
      lines.push('');
      lines.push('### 缺图（需补）');
      d.missing.forEach((m) => lines.push(`- \`${m}\``));
    }
    lines.push('');
    lines.push('## 3. 搜索索引');
    lines.push('');
    lines.push(`- [ ] 确认标题「${d.title}」加入搜索索引`);
    lines.push('- [ ] 确认章节标题与正文进入 `search-index.json`');
    lines.push(`- [ ] 代码块行数：${(d.mdText.match(/^```/gm) || []).length / 2} 个代码块`);
    lines.push('');
    lines.push('## 4. 原始 HTML（预览按文本显示，不会执行）');
    lines.push('');
    if (d.rawHtml && d.rawHtml.length) {
      d.rawHtml.forEach((h) => lines.push('- [ ] 第 ' + h.line + ' 行：' + h.tags.join(' ')));
    } else {
      lines.push('- 正文没有原始 HTML');
    }
    lines.push('');
    lines.push('## 5. 隐私待处理');
    lines.push('');
    if (d.privacy.length) d.privacy.forEach((p) => lines.push(`- [ ] 第 ${p.line} 行：${p.label}`));
    else lines.push('- 未命中常见隐私模式（仍需人工过目）');
    lines.push('');
    lines.push('## 6. 断链');
    lines.push('');
    if (d.brokenLinks.length) d.brokenLinks.forEach((l) => lines.push(`- [ ] \`${l}\` 在站内找不到对应文章`));
    else lines.push('- 未发现指向站内 .md 的断链');
    lines.push('');
    lines.push('> 确认完成后：把本文件与 Markdown、图片一起归档，再走 `node build.mjs` → `check.mjs` → `publish.mjs`。');
    return lines.join('\n');
  }

  /* ---------------- 事件 ---------------- */
  const dz = $('drop-zone');
  const fi = $('file-input');
  dz.addEventListener('click', (e) => {
    if (e.target.tagName !== 'LABEL') fi.click();
  });
  ['dragenter', 'dragover'].forEach((t) =>
    dz.addEventListener(t, (e) => {
      e.preventDefault();
      dz.classList.add('dragging');
    }),
  );
  ['dragleave', 'drop'].forEach((t) =>
    dz.addEventListener(t, (e) => {
      e.preventDefault();
      dz.classList.remove('dragging');
    }),
  );
  dz.addEventListener('drop', (e) => {
    if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) intake(e.dataTransfer.files);
  });
  fi.addEventListener('change', () => {
    if (fi.files && fi.files.length) intake(fi.files);
  });

  $('btn-save').addEventListener('click', () => {
    const c = state.current;
    if (!c) return;
    c.title = $('f-title').value.trim() || c.title;
    c.category = $('f-category').value;
    c.event = $('f-event').value;
    c.tags = $('f-tags').value.trim();
    c.source = $('f-source').value.trim();
    c.updatedAt = new Date().toISOString();
    const idx = state.drafts.findIndex((d) => d.id === c.id);
    if (idx >= 0) state.drafts[idx] = c;
    else state.drafts.unshift(c);
    if (draftsSave()) {
      localStorage.setItem(LAST_KEY, c.id);
      renderDrafts();
      setStatus(`已保存草稿「${c.title}」（浏览器本地，刷新后仍在）。`);
    }
  });
  $('btn-export').addEventListener('click', () => state.current && exportDraft(state.current, false));
  $('btn-checklist').addEventListener('click', () => state.current && exportDraft(state.current, true));
  $('btn-delete').addEventListener('click', () => {
    const c = state.current;
    if (!c) return;
    state.drafts = state.drafts.filter((d) => d.id !== c.id);
    draftsSave();
    renderDrafts();
    $('preview-panel').hidden = true;
    state.current = null;
    setStatus('已清理该篇草稿（本地存储中的副本也删除了）。');
  });

  $('draft-list').addEventListener('click', (e) => {
    const open = e.target.closest('[data-draft-open]');
    const exp = e.target.closest('[data-draft-export]');
    const del = e.target.closest('[data-draft-delete]');
    const find = (id) => state.drafts.find((d) => d.id === id);
    if (open) {
      const d = find(open.dataset.draftOpen);
      if (d) {
        state.current = d;
        renderPreview();
        setStatus(`已载入草稿「${d.title}」。`);
        window.scrollTo({ top: $('preview-panel').offsetTop - 80, behavior: 'smooth' });
      }
    } else if (exp) {
      const d = find(exp.dataset.draftExport);
      if (d) exportDraft(d, true);
    } else if (del) {
      state.drafts = state.drafts.filter((x) => x.id !== del.dataset.draftDelete);
      draftsSave();
      renderDrafts();
      setStatus('已清理该草稿。');
    }
  });

  /* ---------------- 恢复 ---------------- */
  draftsLoad();
  renderDrafts();
  const last = localStorage.getItem(LAST_KEY);
  if (last) {
    const d = state.drafts.find((x) => x.id === last);
    if (d) {
      state.current = d;
      renderPreview();
      setStatus(`已从本地恢复上次的草稿「${d.title}」。`);
    }
  }
  window.__importer = { state, intake, prepareDraft, buildChecklist, draftsSave, exportDraft };
})();
