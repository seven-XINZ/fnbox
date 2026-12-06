(function () {
  const M = (window.FNBOX_MODULES = window.FNBOX_MODULES || {});
  const { icon, bytes, badge, esc } = FB;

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

  M.files = {
    async mount(host, ctx) {
      let scope = 'fnos';
      let path = '';
      let roots = [];
      let layers = [{ id: 'fnos', name: '飞牛层目录' }, { id: 'root', name: '根目录层' }];
      let items = [];
      let selected = new Set();

      host.innerHTML = `
        <div class="card fade-up">
          <div class="toolbar">
            <button class="btn sm ghost" id="f-up" title="上一级">${icon('up', 14)}</button>
            <div class="crumbs" id="f-crumbs" style="flex:1"></div>
            <span class="search">${icon('search', 14)}<input id="f-q" placeholder="搜索当前目录" /></span>
            <button class="btn sm" id="f-new">${icon('plus', 13)} 新建</button>
            <button class="btn sm" id="f-upload">${icon('upload', 13)} 上传</button>
            <input type="file" id="f-file" multiple style="display:none" />
            <button class="btn sm ghost" id="f-again" title="刷新">${icon('refresh', 13)}</button>
          </div>
          <div id="f-rootbar" class="row wrap" style="padding:9px 18px;border-bottom:1px solid var(--line)"></div>
          <div id="f-list" style="max-height:calc(100vh - 300px);overflow:auto"></div>
          <div class="toolbar" style="border-bottom:0;border-top:1px solid var(--line)">
            <span class="dim tiny" id="f-count">—</span><div class="spacer"></div>
            <button class="btn sm ghost" id="f-del" disabled>${icon('trash', 12)} 删除选中</button>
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
        return `scope=${encodeURIComponent(scope)}` + (extra ? '&' + extra : '');
      }

      function renderRootbar() {
        const bar = host.querySelector('#f-rootbar');
        if (!bar) return;
        const layerBtns = layers.map((l) => `<button class="btn sm ${scope === l.id ? 'primary' : 'ghost'} js-layer" data-scope="${l.id}">${icon(l.id === 'root' ? 'terminal' : 'storage', 12)} ${l.name}</button>`).join('');
        const rootBtns = (roots || []).map((r) => `<button class="btn sm ghost js-root" data-p="${esc(r)}">${icon('folder', 12)} ${esc(r)}</button>`).join('');
        bar.innerHTML = `<span class="dim tiny">目录层</span>${layerBtns}<span class="dim" style="width:1px;height:18px;background:var(--line);margin:0 4px"></span>${rootBtns || '<span class="dim tiny">无授权目录</span>'}
          ${scope === 'root' ? '<span class="badge info" style="margin-left:auto">根目录层只读</span>' : ''}`;
        bar.querySelectorAll('.js-layer').forEach((b) => b.addEventListener('click', () => {
          if (scope === b.dataset.scope) return;
          scope = b.dataset.scope;
          path = '';
          load('');
        }));
        bar.querySelectorAll('.js-root').forEach((b) => b.addEventListener('click', () => load(b.dataset.p)));
      }

      async function load(p) {
        try {
          const d = await ctx.api('/api/files?' + apiQuery('path=' + encodeURIComponent(p || '')));
          roots = d.roots || [];
          layers = d.layers || layers;
          if (!roots.length) {
            host.querySelector('#f-list').innerHTML = FB.empty('lock', '未授权任何目录', esc(d.reason || '') + '<br>请在「应用设置 → 可访问的文件」授权，或到「设置 → 存储授权」添加。');
            host.querySelector('#f-crumbs').innerHTML = '';
            host.querySelector('#f-count').textContent = '0 项';
            renderRootbar();
            return;
          }
          path = d.path;
          items = d.items || [];
          host.querySelector('#f-crumbs').innerHTML = crumb(path);
          host.querySelector('#f-up').disabled = !d.parent;
          const canWrite = scope !== 'root' && d.writable;
          host.querySelector('#f-new').style.display = canWrite ? '' : 'none';
          host.querySelector('#f-upload').style.display = canWrite ? '' : 'none';
          host.querySelector('#f-del').style.display = canWrite ? '' : 'none';
          host.querySelector('#f-q').placeholder = scope === 'root' ? '搜索根目录层' : '搜索当前目录';
          renderRootbar();
          render();
        } catch (e) {
          host.querySelector('#f-list').innerHTML = FB.empty('warning', '无法打开目录', esc(e.message));
          renderRootbar();
        }
      }

      function render() {
        selected.clear();
        host.querySelector('#f-count').textContent = `${items.length} 项${selected.size ? ' · 已选 ' + selected.size : ''}`;
        host.querySelector('#f-list').innerHTML = items.length ? items.map((it) => {
          const fi = fileIcon(it.name, it.dir);
          const canWrite = scope !== 'root';
          return `<div class="fitem" data-name="${esc(it.name)}" data-dir="${it.dir ? 1 : 0}">
            <span class="fi ${fi.cls}">${icon(fi.ico, 15)}</span>
            <span class="fn" title="${esc(it.name)}">${esc(it.name)}</span>
            <span class="fs">${it.dir ? '目录' : it.sizeText}</span>
            <span class="fs" style="width:120px;text-align:right">${FB.dateTime(it.mtimeMs || Date.parse(it.mtimeText))}</span>
            <span class="fa">
              ${it.dir ? '' : `<button class="btn sm ghost js-dl" data-path="${esc(joinPath(path, it.name))}" title="下载">${icon('download', 12)}</button>`}
              ${canWrite ? `<button class="btn sm ghost js-ren" data-path="${esc(joinPath(path, it.name))}" data-name="${esc(it.name)}" title="重命名">${icon('external', 12)}</button>
              <button class="btn sm ghost js-del" data-path="${esc(joinPath(path, it.name))}" title="删除" style="color:#ffb0b0">${icon('trash', 12)}</button>` : ''}
            </span>
          </div>`;
        }).join('') : FB.empty('folder', '空目录', scope === 'root' ? '根目录层只读' : '上传文件或新建目录');
        bind();
      }

      function bind() {
        host.querySelectorAll('.fitem').forEach((row) => {
          row.addEventListener('dblclick', () => {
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
              await ctx.api('/api/files/rename', { method: 'POST', body: JSON.stringify({ scope, path: b.dataset.path, name }) });
              FB.toast('已重命名'); load(path); return true;
            },
          });
        }));
        host.querySelectorAll('.js-del').forEach((b) => b.addEventListener('click', async () => {
          const ok = await FB.confirm({ title: '删除', text: `将永久删除 <b>${esc(b.dataset.path)}</b>（不进回收站）。`, okText: '删除' });
          if (!ok) return;
          try { await ctx.api('/api/files/delete', { method: 'POST', body: JSON.stringify({ scope, paths: [b.dataset.path] }) }); FB.toast('已删除'); load(path); }
          catch (e) { FB.toast(e.message, 'err'); }
        }));
      }

      async function preview(p) {
        const name = p.split('/').pop();
        const mt = mediaType(name);
        if (mt) {
          FB.player(FB.url('/api/files/stream?' + apiQuery('path=' + encodeURIComponent(p))), name);
          return;
        }
        if (/\.(jpg|jpeg|png|gif|webp|svg|bmp)$/i.test(name)) {
          const dr = FB.drawer('图片 · ' + name, `<img src="${esc(FB.url('/api/files/stream?' + apiQuery('path=' + encodeURIComponent(p))))}" style="max-width:100%;max-height:calc(100vh - 160px);border-radius:10px" />`, { wide: true, sub: p });
          dr.body.insertAdjacentHTML('afterbegin', `<div class="row mb10"><button class="btn sm" id="pv-dl">${icon('download', 12)} 下载</button></div>`);
          dr.body.querySelector('#pv-dl').addEventListener('click', () => window.open(FB.url('/api/files/download?' + apiQuery('path=' + encodeURIComponent(p))), '_blank'));
          return;
        }
        const dr = FB.drawer('预览 · ' + name, '<div class="dim small">加载中…</div>', { wide: true, sub: p });
        try {
          const r = await ctx.api('/api/files/read?' + apiQuery('path=' + encodeURIComponent(p)));
          dr.body.innerHTML = `<div class="row mb10" style="gap:8px">
              <button class="btn sm" id="pv-dl">${icon('download', 12)} 下载</button>
              ${scope === 'root' ? '<span class="badge info">根目录层只读</span>' : `<button class="btn sm" id="pv-save">${icon('check', 12)} 保存修改</button>`}
              <span class="dim tiny">${bytes(r.size)}</span></div>
            <textarea id="pv-text" class="code" style="width:100%;height:calc(100vh - 220px);font-family:monospace;font-size:12px"></textarea>`;
          const ta = dr.body.querySelector('#pv-text');
          ta.value = r.content;
          dr.body.querySelector('#pv-dl').addEventListener('click', () => window.open(FB.url('/api/files/download?' + apiQuery('path=' + encodeURIComponent(p))), '_blank'));
          dr.body.querySelector('#pv-save')?.addEventListener('click', async () => {
            try { await ctx.api('/api/files/write?' + apiQuery('path=' + encodeURIComponent(p)), { method: 'PUT', body: JSON.stringify({ content: ta.value }) }); FB.toast('已保存'); load(path); }
            catch (e) { FB.toast(e.message, 'err'); }
          });
        } catch (e) {
          dr.body.innerHTML = FB.empty('file', '无法在线预览', esc(e.message)) +
            `<div class="mt16"><button class="btn" id="pv-dl2">${icon('download', 12)} 下载文件</button></div>`;
          dr.body.querySelector('#pv-dl2').addEventListener('click', () => window.open(FB.url('/api/files/download?' + apiQuery('path=' + encodeURIComponent(p))), '_blank'));
        }
      }

      /* 初始读取目录层与授权根 */
      const d0 = await ctx.api('/api/files/scopes').catch(() => ({ fnos: [], root: ['/'], layers }));
      layers = d0.layers || layers;
      const first = await ctx.api('/api/files?' + apiQuery()).catch((e) => ({ roots: [], items: [], reason: e.message }));
      roots = first.roots || [];
      path = first.path || '';
      if (first.items) items = first.items;
      renderRootbar();
      await load(path || (scope === 'root' ? '/' : roots[0] || ''));

      /* 事件 */
      host.querySelector('#f-up').addEventListener('click', () => {
        const parent = path.split('/').slice(0, -1).join('/') || '/';
        load(parent);
      });
      host.querySelector('#f-again').addEventListener('click', () => load(path));
      host.querySelector('#f-new').addEventListener('click', () => {
        if (scope === 'root') { FB.toast('根目录层只读', 'err'); return; }
        FB.modal({
          title: '新建目录',
          body: `<label class="fld"><span>目录名称</span><input type="text" id="nd" placeholder="例如 movies" /></label>
            <div class="hint dim tiny">将创建在 ${esc(path)} 下</div>`,
          okText: '创建',
          onOk: async (box) => {
            const name = box.querySelector('#nd').value.trim();
            if (!name) return false;
            await ctx.api('/api/files/mkdir', { method: 'POST', body: JSON.stringify({ scope, parent: path, name }) });
            FB.toast('目录已创建'); load(path); return true;
          },
        });
      });
      host.querySelector('#f-upload').addEventListener('click', () => { if (scope !== 'root') host.querySelector('#f-file').click(); });
      host.querySelector('#f-file').addEventListener('change', async (e) => {
        const files = Array.from(e.target.files || []);
        for (const f of files) {
          const t = FB.toast(`上传 ${f.name} 0%`, 'info', 60000);
          try {
            await FB.upload('/api/files/upload?' + apiQuery('path=' + encodeURIComponent(path)), f, (p) => { t.textContent = `上传 ${f.name} ${Math.round(p * 100)}%`; });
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
          const r = await ctx.api('/api/files/search?' + apiQuery('q=' + encodeURIComponent(q) + '&path=' + encodeURIComponent(path)));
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
        if (c) load(c.dataset.p);
      });

      this.refresh = async () => load(path);
      return () => {};
    },
  };
})();
