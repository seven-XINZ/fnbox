(function () {
  const M = (window.FNBOX_MODULES = window.FNBOX_MODULES || {});
  const { icon, bytes, pct, badge, esc, meterClass } = FB;

  M.storage = {
    async mount(host, ctx) {
      host.innerHTML = `<div class="empty"><div class="icon spin">${icon('refresh', 26)}</div><h4>读取存储信息…</h4></div>`;
      let data;
      try { data = await ctx.api('/api/storage'); }
      catch (e) { host.innerHTML = FB.empty('warning', '读取失败', esc(e.message)); return; }

      const vols = data.volumes || [];
      const devs = data.devices || [];
      const total = vols.reduce((a, v) => a + v.total, 0);
      const used = vols.reduce((a, v) => a + v.used, 0);

      host.innerHTML = `
        <div class="grid g4">
          ${card('总容量', bytes(total), 'storage', '所有已挂载卷')}
          ${card('已使用', bytes(used), 'storage', `${pct(used / (total || 1) * 100)}% 占用`)}
          ${card('块设备', String(devs.length), 'cpu', '物理磁盘与分区')}
          ${card('SMART', data.smartAvailable ? '可用' : '未安装', 'shield', data.smartAvailable ? '可查看硬盘健康' : '安装 smartmontools 后可用')}
        </div>

        <div class="card mt16 fade-up">
          <div class="card-head"><div><div class="card-title">存储空间</div><div class="card-sub">挂载卷使用率与剩余容量</div></div></div>
          <div class="card-body" id="vol-grid"></div>
        </div>

        <div class="card mt16 fade-up">
          <div class="card-head"><div class="card-title">块设备</div><div class="spacer"></div><span class="dim tiny">lsblk / sysfs</span></div>
          <div class="table-wrap"><table class="tbl"><thead><tr>
            <th>设备</th><th>类型</th><th class="right">容量</th><th>型号</th><th>挂载</th><th>介质</th><th></th>
          </tr></thead><tbody id="dev-body"></tbody></table></div>
        </div>`;

      host.querySelector('#vol-grid').innerHTML = vols.length ? `<div class="grid g2">${vols.map((v) => `
        <div class="card" style="box-shadow:none">
          <div class="card-body" style="padding:16px">
            <div class="row" style="align-items:center;gap:18px;flex-wrap:nowrap">
              <div style="flex:0 0 auto">${FB.donut(v.pct, v.pct >= 90 ? 'var(--red)' : v.pct >= 75 ? 'var(--amber)' : 'var(--accent)', '', 78)}</div>
              <div style="flex:1;min-width:0">
                <div class="row" style="gap:8px;flex-wrap:nowrap">
                  <b class="ellipsis">${esc(v.mount)}</b><span class="badge mute">${esc(v.fsType)}</span>
                  <div class="spacer" style="flex:1"></div>
                  <button class="btn sm ghost js-trim" data-mount="${esc(v.mount)}">${icon('refresh', 12)} TRIM</button>
                </div>
                <div class="dim small mt6 ellipsis">${esc(v.dev)}</div>
                <div class="small mt6">${bytes(v.used)} / ${bytes(v.total)} <span class="dim">· 剩余 ${bytes(v.free)}</span></div>
                <div class="mt8">${FB.bar('用量', v.pct, 100, pct(v.pct) + '%')}</div>
              </div>
            </div>
          </div>
        </div>`).join('')}</div>` : FB.empty('storage', '未发现存储卷', '请确认磁盘已挂载');

      host.querySelector('#dev-body').innerHTML = devs.map((d) => `<tr>
        <td class="mono">${esc(d.name)}</td>
        <td>${badge(d.type, d.type === 'disk' ? 'info' : 'mute')}</td>
        <td class="num">${esc(d.size)}</td>
        <td>${esc(d.model || '—')}</td>
        <td class="mono">${esc(d.mount || '—')}</td>
        <td>${d.rot ? badge('HDD', 'mute') : badge('SSD', 'info')}${d.tran ? ' <span class="dim tiny">' + esc(d.tran) + '</span>' : ''}</td>
        <td class="right">${/sd|nvme|vd|mmc/.test(d.name) ? `<button class="btn sm js-smart" data-dev="/dev/${esc(d.name)}">SMART</button>` : ''}</td>
      </tr>`).join('') || `<tr><td colspan="7">${FB.empty('storage', '无块设备', '')}</td></tr>`;

      host.querySelectorAll('.js-smart').forEach((b) => b.addEventListener('click', async () => {
        const dr = FB.drawer('SMART · ' + b.dataset.dev, '<div class="dim small">读取中…</div>', { sub: 'smartctl -a -j' });
        try {
          const r = await ctx.api('/api/storage/smart?device=' + encodeURIComponent(b.dataset.dev));
          dr.body.innerHTML = r.available ? `
            <dl class="kv">
              <dt>健康</dt><dd>${badge(r.health, r.health === 'PASSED' ? 'ok' : r.health === 'FAILED' ? 'bad' : 'mute')}</dd>
              <dt>型号</dt><dd>${esc(r.model || '—')}</dd>
              <dt>序列号</dt><dd class="mono">${esc(r.serial || '—')}</dd>
              <dt>固件</dt><dd>${esc(r.firmware || '—')}</dd>
              <dt>温度</dt><dd>${r.temp === null ? '—' : r.temp + ' °C'}</dd>
              <dt>通电时间</dt><dd>${r.powerOnHours === null ? '—' : r.powerOnHours + ' 小时'}</dd>
              <dt>重分配扇区</dt><dd>${r.reallocated ?? '—'}</dd>
              <dt>待映射扇区</dt><dd>${r.pending ?? '—'}</dd>
              <dt>CRC 错误</dt><dd>${r.crc ?? '—'}</dd>
            </dl>` : `<div class="dim small">${esc(r.reason || '无法读取 SMART')}</div>`;
        } catch (e) { dr.body.innerHTML = `<div class="dim small">${esc(e.message)}</div>`; }
      }));

      host.querySelectorAll('.js-trim').forEach((b) => b.addEventListener('click', async () => {
        const ok = await FB.confirm({ title: '执行 TRIM', text: `对 <b>${b.dataset.mount}</b> 执行 fstrim，可能耗时数秒。`, okText: '执行' });
        if (!ok) return;
        try { const r = await ctx.api('/api/storage/trim', { method: 'POST', body: JSON.stringify({ mount: b.dataset.mount }) }); FB.toast(r.output || 'TRIM 完成', r.ok ? 'ok' : 'err'); }
        catch (e) { FB.toast(e.message, 'err'); }
      }));

      function card(label, value, ico, foot) {
        return `<div class="card stat fade-up"><div class="stat-top"><span class="ico">${icon(ico, 15)}</span>${label}</div>
          <div class="stat-value" style="font-size:24px">${value}</div><div class="stat-foot">${esc(foot)}</div></div>`;
      }

      this.refresh = async () => { FB.go('storage'); };
    },
  };
})();
