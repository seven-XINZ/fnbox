(function () {
  const M = (window.FNBOX_MODULES = window.FNBOX_MODULES || {});
  const { icon, bytes, esc } = FB;

  function fileIcon(name, dir) {
    if (dir) return { ico: 'folder', cls: 'dir' };
    if (/\.(jpg|jpeg|png|gif|webp|svg|bmp)$/i.test(name)) return { ico: 'file', cls: '' };
    if (/\.(mp4|mkv|avi|mov|ts|webm|m4v)$/i.test(name)) return { ico: 'play', cls: '' };
    if (/\.(mp3|m4a|flac|wav|aac|ogg)$/i.test(name)) return { ico: 'play', cls: '' };
    if (/\.(log|txt|md)$/i.test(name)) return { ico: 'logs', cls: '' };
    return { ico: 'file', cls: '' };
  }

  function joinPath(p, name) {
    if (p === '/') return '/' + name;
    return p.replace(/\/+$/, '') + '/' + name;
  }

  function mediaType(name) {
    if (/\.(mp4|m4v)$/i.test(name)) return 'video/mp4';
    if (/\.(webm)$/i.test(name)) return 'video/webm';
    if (/\.(mkv)$/i.test(name)) return 'video/x-matroska';
    if (/\.(mov)$/i.test(name)) return 'video/quicktime';
    if (/\.(mp3)$/i.test(name)) return 'audio/mpeg';
    if (/\.(m4a|aac)$/i.test(name)) return 'audio/mp4';
    if (/\.(flac)$/i.test(name)) return 'audio/flac';
    if (/\.(wav)$/i.test(name)) return 'audio/wav';
    return '';
  }

  function systemPath(p) {
    return p === '/' || /^\/(etc|boot|usr|bin|sbin|lib|lib64|proc|sys|dev|var|root|opt)(\/|$)/.test(p);
  }

  M.files = {
    async mount(host, ctx) {
      let scope = 'fnos';
      let path = '';
      let roots = [];
      let layers = [{ id: 'fnos', name: '飞牛层目录', desc: '仅授权目录' }, { id: 'root', name: '根目录层', desc: '系统分区' }, { id: 'all', name: '全盘可写', desc: 'root 完整访问' }];
      let items = [];
      let selected = new Map();
      let page = 1;
      let pages = 1;
      let total = 0;
      let pageSize = 200;
      let guarded = false;
      let writable = false;

      host.innerHTML = `
        <div class="card fade-up files-card">
          <div class="toolbar file-tools">
            <button class="btn sm ghost" id="f-up" title="上一级">${icon('up', 14)}</button>
            <div class="crumbs" id="f-crumbs" style="flex:1;min-width:0"></div>
            <div class="jump"><input id="f-jump" placeholder="跳转路径" /><button class="btn sm ghost" id="f-go" title="跳转">${icon('external', 12)}</button></div>
            <span class="search">${icon('search', 14)}<input id="f-q" placeholder="搜索当前目录" /></span>
            <button class="btn sm" id="f-new">${icon('plus', 13)} 新建</button>
            <button class="btn sm" id="f-upload">${icon('upload', 13)} 上传</button>
            <input type="file" id="f-file" multiple style="display:none" />
            <button class="btn sm ghost" id="f-trash" title="回收站">${icon('trash', 13)} 回收站</button>
            <button class="btn sm ghost" id="f-again" title="刷新">${icon('refresh', 13)}</button>
          </div>
          <div id="f-rootbar" class="row wrap file-scopebar"></div>
          <div id="f-warn" class="file-warn" style="display:none"></div>
          <div id="f-list" class="file-list"></div>
          <div class="toolbar file-foot">
            <label class="row tiny"><input type="checkbox" id="f-all" /> 全选</label>
            <span class="dim tiny" id="f-count">—</span>
            <div class="spacer"></div>
            <button class="btn sm ghost" id="f-du" disabled>${icon('search', 12)} 统计大小</button>
            <button class="btn sm ghost" id="f-del" disabled>${icon('trash', 12)} 删除选中</button>
            <div class="file-pager"><button class="btn sm ghost" id="f-prev">‹</button><span class="dim tiny" id="f-page"></span><button class="btn sm ghost" id="f-next">›</button></div>
          </div>
        </div>`;

      const crumb = (p) => {
        const parts = String(p || '').split('/').filter(Boolean);
        let acc = '';
        const segs = parts.map((s, i) => {
          acc += '/' + s;
          return `<span class="crumb ${i === parts.length - 1 ? 'cur' : ''}" data-p="${esc(acc)}">${esc(s)}</span>`;
        });
        return `<span class="crumb" data-p="/">/</span>` + segs.join('<span class="dim">/</span>');
      };

      function apiQuery(extra = '') {
        const q = `scope=${encodeURIComponent(scope)}&page=${page}&pageSize=${pageSize}`;
        return extra ? q + '&' + extra : q;
      }

      function renderRootbar() {
        const bar = host.querySelector('#f-rootbar');
        if (!bar) return;
        const layerBtns = layers.map((l) => `<button class="btn sm ${scope === l.id ? 'primary' : 'ghost'} js-layer" data-scope="${l.id}" title="${esc(l.desc || '')}">${icon(l.id === 'all' ? 'terminal' : l.id === 'root' ? 'storage' : 'folder', 12)} ${l.name}</button>`).join('');
        const rootBtns = (roots || []).map((r) => `<button class="btn sm ghost js-root" data-p="${esc(r)}">${icon('folder', 12)} ${esc(r)}</button>`).join('');
        bar.innerHTML = `<span class="dim tiny">目录层</span>${layerBtns}${rootBtns ? '<span class="file-sep"></span>' + rootBtns : ''}
          ${scope === 'all' ? '<span class="badge bad file-danger">全盘可写 · root</span>' : scope === 'root' ? '<span class="badge warn">根目录层 · 写操作受保护</span>' : ''}`;
        bar.querySelectorAll('.js-layer').forEach((b) => b.addEventListener('click', () => {
          if (scope === b.dataset.scope) return;
          scope = b.dataset.scope;
          page = 1;
          load(b.dataset.scope === 'fnos' ? (roots[0] || '') : '/');
        }));
        bar.querySelectorAll('.js-root').forEach((b) => b.addEventListener('click', () => { page = 1; load(b.dataset.p); }));
      }

      function setWarn() {
        const w = host.querySelector('#f-warn');
        if (!w) return;
        if (scope === 'all') {
          w.style.display = '';
          w.innerHTML = `${icon('warning', 14)} 全盘可写：FnBox 以 root 运行，删除、覆盖和移动会直接影响系统。请只操作你确认的路径。`;
        } else {
          w.style.display = 'none';
        }
      }

      async function load(p, opts = {}) {
        const target = p == null ? path : p;
        if (opts.page) page = opts.page;
        try {
          const d = await ctx.api('/api/files?' + apiQuery('path=' + encodeURIComponent(target || '')));
          roots = d.roots || roots;
          if (Array.isArray(d.layers)) layers = d.layers;
          if (!roots.length) {
            host.querySelector('#f-list').innerHTML = FB.empty('lock', '未授权任何目录', esc(d.reason || '') + '<br>请在「应用设置 → 可访问的文件」授权，或到「设置 → 存储授权」添加。');
            host.querySelector('#f-crumbs').innerHTML = '';
            host.querySelector('#f-count').textContent = '0 项';
            renderRootbar();
            return;
          }
          path = d.path;
          items = d.items || [];
          total = d.total || 0;
          page = d.page || 1;
          pages = d.pages || 1;
          pageSize = d.pageSize || 200;
          guarded = !!d.guarded;
          writable = !!d.writable;
          host.querySelector('#f-crumbs').innerHTML = crumb(path);
          host.querySelector('#f-up').disabled = !d.parent;
          const canWrite = scope !== 'root' || writable;
          host.querySelector('#f-new').style.display = canWrite ? '' : 'none';
          host.querySelector('#f-upload').style.display = canWrite ? '' : 'none';
          host.querySelector('#f-del').style.display = canWrite ? '' : 'none';
          host.querySelector('#f-q').placeholder = scope === 'fnos' ? '搜索当前目录' : '搜索当前层';
          renderRootbar();
          setWarn();
          render();
        } catch (e) {
          host.querySelector('#f-list').innerHTML = FB.empty('warning', '无法打开目录', esc(e.message));
          renderRootbar();
        }
      }

      function updateFooter() {
        const selSize = [...selected.values()].reduce((n, x) => n + (x.dir ? 0 : x.size), 0);
        host.querySelector('#f-count').textContent = `${total} 项${selected.size ? ` · 已选 ${selected.size} · 合计 ${bytes(selSize)}` : ''}`;
        host.querySelector('#f-page').textContent = `${page} / ${pages}`;
        host.querySelector('#f-prev').disabled = page <= 1;
        host.querySelector('#f-next').disabled = page >= pages;
        host.querySelector('#f-all').checked = items.length > 0 && selected.size === items.length;
        host.querySelector('#f-del').disabled = !selected.size;
        host.querySelector('#f-du').disabled = !selected.size;
      }

      function render() {
        selected.clear();
        const canWrite = scope !== 'root' || writable;
        host.querySelector('#f-list').innerHTML = items.length ? items.map((it) => {
          const fi = fileIcon(it.name, it.dir);
          const full = joinPath(path, it.name);
          return `<div class="fitem" data-name="${esc(it.name)}" data-dir="${it.dir ? 1 : 0}" data-link="${it.link ? 1 : 0}" data-size="${it.size || 0}">
            <label class="fcheck"><input type="checkbox" class="js-check" data-path="${esc(full)}" data-dir="${it.dir ? 1 : 0}" data-size="${it.size || 0}" /></label>
            <span class="fi ${fi.cls}">${icon(fi.ico, 15)}</span>
            <span class="fn" title="${esc(it.name)}">${esc(it.name)}${it.link ? ' <span class="badge info">链接</span>' : ''}</span>
            <span class="fs">${it.dir ? '目录' : esc(it.sizeText)}</span>
            <span class="fs fdate">${FB.dateTime(it.mtimeMs || Date.parse(it.mtimeText))}</span>
            <span class="fa">
              ${it.dir ? '' : `<button class="btn sm ghost js-dl" data-path="${esc(full)}" title="下载">${icon('download', 12)}</button>`}
              ${canWrite ? `<button class="btn sm ghost js-ren" data-path="${esc(full)}" data-name="${esc(it.name)}" title="重命名">${icon('external', 12)}</button>
              <button class="btn sm ghost js-del" data-path="${esc(full)}" data-name="${esc(it.name)}" title="删除" style="color:#ffb0b0">${icon('trash', 12)}</button>` : ''}
            </span>
          </div>`;
        }).join('') : FB.empty('folder', '空目录', scope === 'root' ? '系统目录为空或已被折叠' : '上传文件或新建目录');
        bind();
        updateFooter();
      }

      function bind() {
        host.querySelectorAll('.js-check').forEach((cb) => cb.addEventListener('change', () => {
          const p = cb.dataset.path;
          if (cb.checked) selected.set(p, { dir: cb.dataset.dir === '1', size: Number(cb.dataset.size || 0) });
          else selected.delete(p);
          updateFooter();
        }));
        host.querySelectorAll('.fitem').forEach((row) => {
          row.addEventListener('dblclick', () => {
            if (row.dataset.link === '1') { FB.toast('符号链接只展示，不跟随打开', 'warn'); return; }
            if (row.dataset.dir === '1') load(joinPath(path, row.dataset.name));
            else preview(joinPath(path, row.dataset.name));
          });
        });
        host.querySelectorAll('.js-dl').forEach((b) => b.addEventListener('click', () => {
          window.open(FB.url('/api/files/download?' + apiQuery('path=' + encodeURIComponent(b.dataset.path))), '_blank');
        }));
        host.querySelectorAll('.js-ren').forEach((b) => b.addEventListener('click', () => {
          FB.modal({
            title: '重命名',
            body: `<label class="fld"><span>新名称</span><input type="text" id="rn" value="${esc(b.dataset.name)}" /></label>`,
            okText: '重命名',
            onOk: async (box) => {
              const name = box.querySelector('#rn').value.trim();
              if (!name) return false;
              await withGuard(async (override) => {
                await ctx.api('/api/files/rename', { method: 'POST', body: JSON.stringify({ scope, path: b.dataset.path, name, override }) });
              });
              FB.toast('已重命名'); load(path); return true;
            },
          });
        }));
        host.querySelectorAll('.js-del').forEach((b) => b.addEventListener('click', () => removePaths([b.dataset.path])));
      }

      async function withGuard(fn) {
        try { return await fn(false); }
        catch (e) {
          if (e.code !== 'EGUARDED') throw e;
          const ok = await FB.confirm({ title: '系统保护目录', text: '该路径位于系统保护目录，写入可能影响 NAS 启动或系统服务。确认继续？本次操作会记录审计。', okText: '仍然写入' });
          if (!ok) throw Object.assign(new Error('已取消'), { code: 'CANCELLED' });
          return fn(true);
        }
      }

      async function removePaths(paths) {
        if (!paths.length) return;
        const hardChoice = await new Promise((resolve) => {
          const m = FB.modal({
            title: `删除 ${paths.length} 项`,
            body: `<div class="small" style="line-height:1.7">默认移入回收站，可在「回收站」中还原。<br><span class="dim tiny">回收站位于数据目录，清空后才真正释放空间。</span></div>
              <label class="row tiny mt12"><input type="checkbox" id="del-hard" /> 永久删除（不可恢复）</label>
              <label class="fld" id="del-confirm-box" style="display:none"><span>输入文件名确认永久删除</span><input id="del-confirm" placeholder="${esc(paths.length === 1 ? paths[0].split('/').pop() : '')}" /></label>`,
            okText: '继续',
            danger: true,
            onOk: (box) => {
              const hard = box.querySelector('#del-hard').checked;
              const confirm = box.querySelector('#del-confirm')?.value.trim() || '';
              resolve({ hard, confirm });
              return true;
            },
            onCancel: () => resolve(null),
          });
          setTimeout(() => {
            const cb = m.box.querySelector('#del-hard');
            cb?.addEventListener('change', () => {
              const box = m.box.querySelector('#del-confirm-box');
              if (box) box.style.display = cb.checked ? '' : 'none';
            });
          }, 0);
        });
        if (!hardChoice) return;
        if (hardChoice.hard && paths.length > 1) { FB.toast('永久删除一次只能选择一个文件', 'err'); return; }
        try {
          await withGuard(async (override) => {
            const body = { scope, paths, hard: hardChoice.hard, override };
            if (hardChoice.hard) body.confirm = hardChoice.confirm;
            await ctx.api('/api/files/delete', { method: 'POST', body: JSON.stringify(body) });
          });
          FB.toast(hardChoice.hard ? '已永久删除' : '已移入回收站，可还原');
          load(path);
        } catch (e) { FB.toast(e.message, 'err'); }
      }

      async function preview(p) {
        const name = p.split('/').pop();
        const mt = mediaType(name);
        if (mt) {
          FB.player(FB.url('/api/files/stream?' + apiQuery('path=' + encodeURIComponent(p))), name);
          return;
        }
        if (/\.(jpg|jpeg|png|gif|webp|svg|bmp)$/i.test(name)) {
          const dr = FB.drawer('图片 · ' + name, `<img src="${esc(FB.url('/api/files/stream?' + apiQuery('path=' + encodeURIComponent(p))))}" style="max-width:100%;max-height:calc(100dvh - 160px);border-radius:10px" />`, { wide: true, sub: p });
          dr.body.insertAdjacentHTML('afterbegin', `<div class="row mb10"><button class="btn sm" id="pv-dl">${icon('download', 12)} 下载</button></div>`);
          dr.body.querySelector('#pv-dl').addEventListener('click', () => window.open(FB.url('/api/files/download?' + apiQuery('path=' + encodeURIComponent(p))), '_blank'));
          return;
        }
        const dr = FB.drawer('预览 · ' + name, '<div class="dim small">加载中…</div>', { wide: true, sub: p });
        try {
          const r = await ctx.api('/api/files/read?' + apiQuery('path=' + encodeURIComponent(p)));
          dr.body.innerHTML = `<div class="row mb10" style="gap:8px">
              <button class="btn sm" id="pv-dl">${icon('download', 12)} 下载</button>
              <button class="btn sm" id="pv-save">${icon('check', 12)} 保存修改</button>
              <span class="dim tiny">${bytes(r.size)}</span></div>
            <textarea id="pv-text" class="code" style="width:100%;height:calc(100dvh - 220px);font-family:monospace;font-size:12px"></textarea>`;
          const ta = dr.body.querySelector('#pv-text');
          ta.value = r.content;
          dr.body.querySelector('#pv-dl').addEventListener('click', () => window.open(FB.url('/api/files/download?' + apiQuery('path=' + encodeURIComponent(p))), '_blank'));
          dr.body.querySelector('#pv-save')?.addEventListener('click', async () => {
            try {
              await withGuard(async (override) => {
                await ctx.api('/api/files/write?' + apiQuery('path=' + encodeURIComponent(p)), { method: 'PUT', body: JSON.stringify({ content: ta.value, override }) });
              });
              FB.toast('已保存'); load(path);
            } catch (e) { FB.toast(e.message, 'err'); }
          });
        } catch (e) {
          dr.body.innerHTML = FB.empty('file', '无法在线预览', esc(e.message)) +
            `<div class="mt16"><button class="btn" id="pv-dl2">${icon('download', 12)} 下载文件</button></div>`;
          dr.body.querySelector('#pv-dl2').addEventListener('click', () => window.open(FB.url('/api/files/download?' + apiQuery('path=' + encodeURIComponent(p))), '_blank'));
        }
      }

      async function openTrash() {
        const dr = FB.drawer('回收站', '<div class="dim small">加载中…</div>', { wide: true, sub: '删除的文件会先进入这里，可还原' });
        const draw = async () => {
          try {
            const r = await ctx.api('/api/files/trash');
            dr.body.innerHTML = r.items.length ? `<div class="file-list">${r.items.map((it) => `<div class="fitem">
                <span class="fi dir">${icon(it.dir ? 'folder' : 'file', 15)}</span>
                <span class="fn"><span title="${esc(it.original)}">${esc(it.original)}</span><div class="dim tiny">${FB.dateTime(it.at)} · ${esc(it.sizeText)}</div></span>
                <span class="spacer" style="flex:1"></span>
                <button class="btn sm" data-restore="${esc(it.id)}">还原</button>
                <button class="btn sm ghost" data-purge="${esc(it.id)}" style="color:#ffb0b0">清除</button>
              </div>`).join('')}</div>` : FB.empty('trash', '回收站为空', '被删除的项目会出现在这里');
            dr.body.querySelectorAll('[data-restore]').forEach((b) => b.addEventListener('click', async () => {
              try { await ctx.api('/api/files/restore', { method: 'POST', body: JSON.stringify({ id: b.dataset.restore }) }); FB.toast('已还原'); draw(); load(path); }
              catch (e) { FB.toast(e.message, 'err'); }
            }));
            dr.body.querySelectorAll('[data-purge]').forEach((b) => b.addEventListener('click', async () => {
              const ok = await FB.confirm({ title: '清除回收站项目', text: '清除后无法恢复。', okText: '清除' });
              if (!ok) return;
              try { await ctx.api('/api/files/trash/' + encodeURIComponent(b.dataset.purge), { method: 'DELETE' }); FB.toast('已清除'); draw(); }
              catch (e) { FB.toast(e.message, 'err'); }
            }));
          } catch (e) { dr.body.innerHTML = FB.empty('warning', '读取回收站失败', esc(e.message)); }
        };
        draw();
      }

      async function confirmSystemWrite() {
        if (scope === 'fnos' || !systemPath(path)) return true;
        return FB.confirm({ title: '系统分区写入', text: '你正在向 / 或系统分区写入。系统盘写满会导致 NAS 无法启动，确认继续？', okText: '继续' });
      }

      /* 初始读取目录层与授权根 */
      const d0 = await ctx.api('/api/files/scopes').catch(() => ({ fnos: [], root: ['/'], all: ['/'], layers }));
      layers = d0.layers || layers;
      roots = d0.fnos || [];
      renderRootbar();
      await load(scope === 'fnos' ? (roots[0] || '') : '/');

      /* 事件 */
      host.querySelector('#f-up').addEventListener('click', () => {
        const parent = path.split('/').slice(0, -1).join('/') || '/';
        page = 1;
        load(parent);
      });
      host.querySelector('#f-again').addEventListener('click', () => load(path));
      host.querySelector('#f-go').addEventListener('click', () => {
        const v = host.querySelector('#f-jump').value.trim();
        if (v) { page = 1; load(v); }
      });
      host.querySelector('#f-jump').addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { const v = e.target.value.trim(); if (v) { page = 1; load(v); } }
      });
      host.querySelector('#f-trash').addEventListener('click', openTrash);
      host.querySelector('#f-prev').addEventListener('click', () => { if (page > 1) load(path, { page: page - 1 }); });
      host.querySelector('#f-next').addEventListener('click', () => { if (page < pages) load(path, { page: page + 1 }); });
      host.querySelector('#f-all').addEventListener('change', (e) => {
        selected.clear();
        if (e.target.checked) {
          host.querySelectorAll('.js-check').forEach((cb) => {
            cb.checked = true;
            selected.set(cb.dataset.path, { dir: cb.dataset.dir === '1', size: Number(cb.dataset.size || 0) });
          });
        } else {
          host.querySelectorAll('.js-check').forEach((cb) => { cb.checked = false; });
        }
        updateFooter();
      });
      host.querySelector('#f-del').addEventListener('click', () => removePaths([...selected.keys()]));
      host.querySelector('#f-du').addEventListener('click', async () => {
        const p = [...selected.keys()][0];
        if (!p) return;
        try {
          const r = await ctx.api('/api/files/du?' + apiQuery('path=' + encodeURIComponent(p)));
          FB.toast(`${p}：${r.output || '无结果'}`);
        } catch (e) { FB.toast(e.message, 'err'); }
      });
      host.querySelector('#f-new').addEventListener('click', async () => {
        if (!(await confirmSystemWrite())) return;
        const make = async (override) => {
          FB.modal({
            title: '新建目录',
            body: `<label class="fld"><span>目录名称</span><input type="text" id="nd" placeholder="例如 movies" /></label>
              <div class="hint dim tiny">将创建在 ${esc(path)} 下</div>`,
            okText: '创建',
            onOk: async (box) => {
              const name = box.querySelector('#nd').value.trim();
              if (!name) return false;
              await ctx.api('/api/files/mkdir', { method: 'POST', body: JSON.stringify({ scope, parent: path, name, override }) });
              FB.toast('目录已创建'); load(path); return true;
            },
          });
        };
        try { await withGuard(make); } catch (e) { if (e.code !== 'CANCELLED') FB.toast(e.message, 'err'); }
      });
      host.querySelector('#f-upload').addEventListener('click', async () => {
        if (!(await confirmSystemWrite())) return;
        host.querySelector('#f-file').click();
      });
      host.querySelector('#f-file').addEventListener('change', async (e) => {
        const files = Array.from(e.target.files || []);
        if (!files.length) return;
        let override = false;
        if (guarded) {
          const ok = await FB.confirm({ title: '系统保护目录', text: `${path} 位于系统保护目录，上传会写入系统分区。确认继续？`, okText: '仍然上传' });
          if (!ok) { e.target.value = ''; return; }
          override = true;
        }
        for (const f of files) {
          const t = FB.toast(`上传 ${f.name} 0%`, 'info', 60000);
          try {
            await FB.upload('/api/files/upload?' + apiQuery('path=' + encodeURIComponent(path) + '&override=' + (override ? '1' : '0')), f, (p) => { t.textContent = `上传 ${f.name} ${Math.round(p * 100)}%`; });
            t.remove(); FB.toast(`${f.name} 上传完成`);
          } catch (err) { t.remove(); FB.toast(`${f.name}: ${err.message}`, 'err'); }
        }
        e.target.value = '';
        load(path);
      });
      host.querySelector('#f-q').addEventListener('keydown', async (e) => {
        if (e.key !== 'Enter') return;
        const q = e.target.value.trim();
        if (!q) { load(path); return; }
        try {
          const r = await ctx.api('/api/files/search?' + `scope=${encodeURIComponent(scope)}&q=${encodeURIComponent(q)}&path=${encodeURIComponent(path)}`);
          host.querySelector('#f-list').innerHTML = r.results.length
            ? `<div class="toolbar" style="border-bottom:1px solid var(--line)"><span class="dim tiny">搜索 “${esc(q)}” · ${r.count} 个结果</span></div>` +
              r.results.map((x) => `<div class="fitem" data-p="${esc(x.path)}" data-dir="${x.dir ? 1 : 0}">
                <span class="fi ${x.dir ? 'dir' : ''}">${icon(x.dir ? 'folder' : 'file', 15)}</span>
                <span class="fn">${esc(x.path)}</span><span class="fs">${esc(x.sizeText)}</span>
              </div>`).join('')
            : FB.empty('search', '没有匹配项', '试试其他关键词');
          host.querySelectorAll('.fitem').forEach((row) => row.addEventListener('dblclick', () => {
            if (row.dataset.dir === '1') load(row.dataset.p);
            else preview(row.dataset.p);
          }));
        } catch (err) { FB.toast(err.message, 'err'); }
      });
      host.querySelector('#f-crumbs').addEventListener('click', (e) => {
        const c = e.target.closest('.crumb');
        if (c) { page = 1; load(c.dataset.p); }
      });

      this.refresh = async () => load(path);
      return () => {};
    },
  };
})();
