/* Bili Vote Tracker — v2 共享数据层（无框架，两套设计共用）
 * 依赖 /assets/logic.js 的 window.BVTLogic（fmt / dateFmt / heroSrc / rankSort / fmtDelta）
 * 只做数据与通用组件，不含任何版式样式。
 */
(function (global) {
  'use strict';
  const L = global.BVTLogic || {};
  const fmt = L.fmt || (n => Number(n || 0).toLocaleString('zh-CN'));
  const dateFmt = L.dateFmt || (s => s || '-');
  const heroSrc = L.heroSrc || (() => '');
  const rankSort = L.rankSort || ((a, b) => (b.votes || 0) - (a.votes || 0));

  const WINDOWS = [
    ['1m', '1 分钟'],
    ['5m', '5 分钟'],
    ['30m', '30 分钟'],
    ['6h', '6 小时'],
    ['24h', '24 小时'],
  ];

  async function getJSON(url) {
    const r = await fetch(url, { headers: { accept: 'application/json' } });
    if (!r.ok) throw new Error(url + ' → ' + r.status);
    return r.json();
  }

  /* 主数据：候选人 + 全局统计（一次并发） */
  async function load() {
    const [latest, stats] = await Promise.all([
      getJSON('/api/latest').catch(() => []),
      getJSON('/api/stats').catch(() => ({})),
    ]);
    const rows = (Array.isArray(latest) ? latest : [])
      .map(x => ({
        title: x.title || '匿名',
        votes: Number(x.votes) || 0,
        captured_at: x.captured_at || '',
        hero: heroSrc(x.title),
      }))
      .sort(rankSort);
    const max = Math.max(1, ...rows.map(r => r.votes));
    rows.forEach((r, i) => { r.rank = i + 1; r.share = r.votes / max; });
    return { rows, stats: stats || {}, max };
  }

  /* 每个候选人的 5 个时间窗增量（并发；失败记 null 不阻塞） */
  async function diffs(titles) {
    const out = {};
    await Promise.all(titles.map(async t => {
      try {
        const j = await getJSON('/api/diff?title=' + encodeURIComponent(t));
        out[t] = j && j.intervals ? j.intervals : {};
      } catch (e) { out[t] = {}; }
    }));
    return out;
  }

  const delta = (d, k) => {
    const v = d && d[k] && d[k].delta;
    return Number.isFinite(Number(v)) ? Number(v) : null;
  };

  /* 单人历史序列（抽屉用） */
  async function history(title, limit) {
    try {
      const j = await getJSON('/api/history?title=' + encodeURIComponent(title) + '&limit=' + (limit || 120));
      return (Array.isArray(j) ? j : []).map(p => ({ t: p.captured_at, v: Number(p.votes) || 0 }));
    } catch (e) { return []; }
  }

  /* ---------- 迷你走势（纯 SVG，跟随 currentColor） ---------- */
  function sparkline(points, opts) {
    const o = Object.assign({ width: 220, height: 44, area: true, label: '' }, opts || {});
    if (!points.length) return '<svg class="spark" viewBox="0 0 ' + o.width + ' ' + o.height + '" role="img" aria-label="暂无走势数据"></svg>';
    const vs = points.map(p => p.v);
    const min = Math.min(...vs), max = Math.max(...vs);
    const flat = max === min;
    const span = max - min || 1;
    const x = i => (points.length === 1 ? o.width / 2 : (i / (points.length - 1)) * o.width);
    const y = v => flat ? o.height / 2 : o.height - 3 - ((v - min) / span) * (o.height - 6);
    const line = points.map((p, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(p.v).toFixed(1)).join(' ');
    const areaPath = o.area
      ? '<path class="spark-area" d="' + line + ' L' + o.width + ' ' + o.height + ' L0 ' + o.height + ' Z"/>'
      : '';
    const said = (o.label || ('票数走势：从 ' + fmt(vs[0]) + ' 到 ' + fmt(vs[vs.length - 1]) + '，最低 ' + fmt(min) + '，最高 ' + fmt(max)))
      + (flat ? '，区间内无变化' : '');
    return '<svg class="spark" viewBox="0 0 ' + o.width + ' ' + o.height + '" preserveAspectRatio="none" role="img" aria-label="'
      + said.replace(/"/g, '&quot;') + '">'
      + areaPath + '<path class="spark-line" d="' + line + '"/></svg>';
  }

  /* ---------- 增量小标 ---------- */
  function deltaChip(v, label) {
    const tag = label ? label + '：' : '';
    if (v === null) return '<span class="dchip dchip-na" aria-label="' + tag + '无增量数据">—</span>';
    const cls = v > 0 ? 'pos' : (v < 0 ? 'neg' : 'zero');
    const txt = v > 0 ? '+' + fmt(v) : (v < 0 ? '−' + fmt(Math.abs(v)) : '0');
    const said = v > 0 ? '增加 ' + fmt(v) + ' 票' : (v < 0 ? '减少 ' + fmt(Math.abs(v)) + ' 票' : '无变化');
    return '<span class="dchip ' + cls + '" aria-label="' + tag + said + '">'
      + (label ? '<i>' + label + '</i>' : '') + txt + '</span>';
  }

  /* ---------- 抽屉：候选人详情 ---------- */
  async function openDrawer(cand, d, host) {
    const el = document.getElementById(host || 'drawer');
    if (!el) return;
    const series = await history(cand.title, 160);
    // 都是同一天的采集就把日期省掉，只留时刻，表格更好读
    const dayOf = s => String(s || '').slice(0, 10);
    const sameDay = series.length > 1 && series.every(p => dayOf(p.t) === dayOf(series[0].t));
    const stamp = s => {
      if (!sameDay) return dateFmt(s);
      const m = String(s || '').match(/(\d{2}:\d{2})/);
      return m ? m[1] : dateFmt(s);
    };
    const rowsHtml = series.slice(-14).reverse().map((p, i, arr) => {
      const prev = series[series.length - 1 - i - 1];
      const dlt = prev ? p.v - prev.v : null;
      return '<tr><td>' + stamp(p.t) + '</td><td class="num">' + fmt(p.v) + '</td><td class="num">'
        + (dlt === null ? '—' : (dlt > 0 ? '+' : '') + fmt(dlt)) + '</td></tr>';
    }).join('') || '<tr><td colspan="3" class="dr-empty">暂无采集记录</td></tr>';

    el.innerHTML = ''
      + '<div class="dr-head">'
      + (cand.hero ? '<img class="dr-cover" src="' + cand.hero + '" alt="">' : '')
      + '<div class="dr-title"><span class="dr-rank">#' + cand.rank + '</span>'
      + '<h3>' + cand.title + '</h3>'
      + '<p>' + fmt(cand.votes) + ' 票 · 占榜首 ' + Math.round(cand.share * 100) + '%</p></div>'
      + '<button type="button" class="dr-close" aria-label="关闭详情">×</button>'
      + '</div>'
      + '<div class="dr-body">'
      + '<div class="dr-section"><div class="dr-label">票数走势（最近 ' + series.length + ' 次采集）</div>'
      + '<div class="dr-chart">' + sparkline(series.slice(-80), { width: 380, height: 120,
          label: cand.title + ' 最近 ' + series.length + ' 次采集的票数走势' }) + '</div>'
      + '<p class="dr-range">' + (series.length
          ? '<span>' + BVT_minmax(series) + (series.every(p => p.v === series[0].v) ? '（区间内无变化）' : '') + '</span><span>' + dateFmt(series[0].t) + ' → ' + dateFmt(series[series.length - 1].t) + '</span>'
          : '<span>暂无采集记录</span>') + '</p></div>'
      + '<div class="dr-section"><div class="dr-label">时间窗增量</div><div class="dr-grid">'
      + WINDOWS.map(([k, name]) => '<div class="dr-cell"><span>' + name + '</span>' + deltaChip(delta(d, k)) + '</div>').join('')
      + '</div></div>'
      + '<div class="dr-section"><div class="dr-label">最近采集</div>'
      + '<table class="dr-table"><caption class="dr-caption">' + cand.title + ' 最近 14 次采集'
      + (sameDay ? '（' + dayOf(series[0].t) + ' 同一天，仅显示时刻）' : '') + '</caption>'
      + '<thead><tr><th scope="col">采集时间</th><th scope="col" class="num">票数</th><th scope="col" class="num">增量</th></tr></thead>'
      + '<tbody>' + rowsHtml + '</tbody></table></div>'
      + '</div>';
    el.classList.add('open');
    document.body.classList.add('drawer-open');
    lastFocus = document.activeElement;
    const close = el.querySelector('.dr-close');
    if (close) { close.onclick = closeDrawer; close.focus(); }
  }
  let lastFocus = null;
  function closeDrawer() {
    const el = document.getElementById('drawer');
    if (el) el.classList.remove('open');
    document.body.classList.remove('drawer-open');
    if (lastFocus && typeof lastFocus.focus === 'function') { lastFocus.focus(); lastFocus = null; }
  }
  function BVT_minmax(series) {
    const vs = series.map(p => p.v);
    return '最低 ' + fmt(Math.min(...vs)) + ' · 最高 ' + fmt(Math.max(...vs));
  }

  global.BVT = {
    WINDOWS, load, diffs, delta, history,
    sparkline, deltaChip, openDrawer, closeDrawer, fmt, dateFmt, heroSrc,
  };
})(window);
