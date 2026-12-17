// 学区房(咨询相关 → 学区房):挂牌网站 各校网内的在售住宅。左栏按 分区 → 学校;中间清单(封面 + 筛选 + 排序);点一行开详情弹窗。
// 数据:GET /api/schoolhomes(清单 + 各学校计数 + 采集概况)、GET /api/schoolhomes/item?id=(单条全量)、图片 /shfile/<uid>/<文件>。
// 采集在插件弹窗「学区房」面板(listing.js);学校清单在后端 core/providers/schoolhomes.py。
const SH = { items: [], schools: [], ov: {}, sel: [], fold: {}, q: '', st: 'live', beds: 'all', title: 'all', price: 'all', flag: 'all', suburb: '', sort: 'listed', dir: -1, page: 0,
  view: 'rank', band: 'gt250', rsort: 'total' };   // view: rank 排行榜 | list 清单;band 价位段;rsort 排行榜按哪一项排
// 价位段和维度的名字要和 script_datacollect/sh_score.py 的 PARAMS 对上
const SH_BANDS = [['lt100', '100 万以下'], ['100_150', '100–150 万'], ['150_250', '150–250 万'], ['gt250', '250 万以上']];
const SH_DIMS = [['land', '土地', 28], ['building', '房屋', 28], ['aspect', '朝向景观', 17], ['location', '位置', 17], ['street', '街区', 10]];
const SH_PAGE = 100;
const shMoney = n => n == null ? '' : '$' + Math.round(n).toLocaleString('en-NZ');
const shWan = n => n == null ? '' : (n >= 1e6 ? (n / 1e6).toFixed(n % 1e5 ? 2 : 1).replace(/\.?0+$/, '') + 'M' : Math.round(n / 1000) + 'K');
const shRef = it => it.price_search || it.avm || null;                 // 排序和价位筛选用的参考价:网站给这套房挂的搜索价,没有就用估价
const shDays = it => { if (!it.listed_at) return null; const end = it.gone_at ? new Date(it.gone_at) : new Date(); return Math.max(0, Math.round((end - new Date(it.listed_at + 'T00:00:00')) / 864e5)); };
// 降价幅度:标价记录里最早的搜索价 → 现在的;没降返回 0
const shDrop = it => { const h = (it.price_hist || []).filter(x => x.search > 0); if (h.length < 2) return 0; const a = h[0].search, b = h[h.length - 1].search; return b < a ? Math.round((a - b) / a * 100) : 0; };
const shTitleKind = t => { t = String(t || '').toLowerCase(); return !t ? '' : /freehold|fee simple/.test(t) ? 'freehold' : /cross/.test(t) ? 'cross' : /unit|strata/.test(t) ? 'unit' : 'other'; };
const SH_TITLE_CN = { freehold: '永久产权', cross: '交叉租赁', unit: '单元产权', other: '其它' };

// 公开模式:同一份脚本也用在发布到个人主页的公开页上(core/sh_publish.py 生成,页面先设 window.SH_PUB = true)。公开页只有已发布的房源,
// 数据是静态 JSON、图片在 f/(大图)和 t/(缩略图);不显示采集进度、评分参数、中介和原页面链接,详情末尾放联系方式。
const SH_PUB = !!window.SH_PUB;
function shImg(file, thumb) { return SH_PUB ? (thumb ? 't/' + file + '.webp' : 'f/' + file) : '/shfile/' + file + (thumb ? '?w=240' : ''); }
// 手机适配(屏宽 ≤ 760):左栏学校清单收成弹出面板、两张表改成卡片、详情弹窗铺满全屏;样式在 app.css 末尾的 .sh* 一段。电脑端不变
const SH_MQ = window.matchMedia ? window.matchMedia('(max-width:760px)') : { matches: false };
function shMob() { return !!SH_MQ.matches; }
if (SH_MQ.addEventListener) SH_MQ.addEventListener('change', () => { if (document.getElementById('shtable')) shRender(); });
function shSide(v) { SH.sideOpen = !!v; const e = document.querySelector('#root .shside'); if (e) e.classList.toggle('open', SH.sideOpen); }
function shFilt() { SH.fopen = !SH.fopen; shDraw(); }
async function loadSchoolhomes() {
  let d; try { d = await api('/api/schoolhomes'); } catch (e) { d = { items: [], schools: [], overview: {} }; }
  SH.items = d.items || []; SH.schools = d.schools || []; SH.ov = d.overview || {}; SH.canPub = !!d.can_pub; SH.pubUrl = d.pub_url || '';
  if ((d.bands || []).length) SH_BANDS.splice(0, SH_BANDS.length, ...d.bands);
  if (!SH_BANDS.some(b => b[0] === SH.band)) SH.band = SH_BANDS[SH_BANDS.length - 1][0];      // 默认看最贵的一档(用户 2026-12-13 定:250 万以上);档位名对不上时取最后一档                 // 价位段的名字跟着分界线变
  if (d.weights) SH_DIMS.forEach(x => { if (d.weights[x[0]] != null) x[2] = d.weights[x[0]]; });   // 维度权重可在「评分参数」里改
  SH.sel = SH.sel.filter(id => SH.schools.some(s => s.id === id));
  if (SH_PUB && !SH.pubInit) { SH.pubInit = 1; SH.view = 'list'; SH.st = 'all'; }      // 公开页房源不多:先看清单(全部状态),排行榜留作第二个视图
  const st = document.getElementById('stat'); if (st) st.textContent = '新西兰房产 · ' + SH.items.length + ' 套';
  shRender();
  if (SH_PUB) { const m = /[#&]h=([\w-]+)/.exec(location.hash); if (m && SH.items.some(x => x.id === m[1])) shDetail(m[1]); }
}
// 左栏可以多选:选了几所学校,就只看同时在这几所学校校网里的房子(小学 + 初中 + 高中叠起来才是一套房的学区)
function shPick(id) { if (!id) SH.sel = []; else if (SH.sel.includes(id)) SH.sel = SH.sel.filter(x => x !== id); else SH.sel = SH.sel.concat([id]); SH.page = 0; SH.suburb = ''; shRender(); }
function shFold(a) { SH.fold[a] = !shFolded(a); shRender(); }
function shFolded(a) { return SH.fold[a] != null ? SH.fold[a] : !SH.schools.some(s => s.area === a && (s.total || SH.sel.includes(s.id))); }
function shIn(it, extra) { const z = it.zones || it.schools || []; return SH.sel.every(id => z.includes(id)) && (!extra || z.includes(extra)); }
const SH_LV = { '高中': ['高', '#4338ca', '#eef2ff'], '初中': ['初', '#0f766e', '#ccfbf1'], '小学': ['小', '#b45309', '#fef3c7'] };
function shShort(n) { return String(n || '').replace(/\s+(Primary School|School|College)$/i, '').replace(/Intermediate/i, 'Int').replace(/High School$/i, 'High').replace(/Grammar School$/i, 'Grammar'); }
function shZoneListHtml(it) {      // 详情页「School Zones → In zone」那份清单(插件 0.23.6 起采):这套房在校网内的全部公立学校,含不在我们关注清单里的
  const z = it.school_zones; if (!z || !(z.in || []).length) return it.school_zones_at || SH_PUB ? '' : '<div style="font-size:11.5px;color:#94a3b8;margin-top:4px">上面是按网站那段说明文字认的；这套还没读过详情页的「In zone」学校清单（插件 0.23.6 起会读，老的会回去补）。</div>';
  const mine = SH.schools.map(s => s.id), lv = y => /^(9|10|11)-/.test(y) ? '高中' : /^7-8$/.test(y) ? '初中' : /^1-/.test(y) ? '小学' : '';
  const rows = z.in.slice().sort((a, b) => ['高中', '初中', '小学', ''].indexOf(lv(a.years)) - ['高中', '初中', '小学', ''].indexOf(lv(b.years))).map(x => '<tr><td style="padding:2px 10px 2px 0;color:' + ((SH_LV[lv(x.years)] || [0, '#64748b'])[1]) + '">' + (lv(x.years) || esc(x.years)) + '</td><td style="padding:2px 10px 2px 0;' + (mine.includes(x.id) ? 'font-weight:600' : 'color:#475569') + '">' + esc(x.name) + '</td><td style="padding:2px 10px 2px 0;color:#64748b">' + (x.years ? esc(x.years) + ' 年级' : '') + '</td><td style="padding:2px 10px 2px 0;color:#64748b">' + (x.decile != null ? 'Decile ' + x.decile : '') + '</td><td style="padding:2px 10px 2px 0;color:#64748b">' + (x.eqi != null ? 'EQI ' + x.eqi : '') + '</td><td style="padding:2px 0;color:#64748b">' + (x.km != null ? x.km + ' 公里' : '') + '</td></tr>').join('');
  return '<div style="font-size:11.5px;color:#94a3b8;margin:6px 0 2px">' + (SH_PUB ? '校网内的公立学校' : '网站「In zone」清单') + '（校网内的公立学校，共 ' + z.in.length + ' 所；另有校网外 ' + (z.out || []).length + ' 所、私立 ' + (z.private || []).length + ' 所没列）：</div><table style="border-collapse:collapse;font-size:12.5px">' + rows + '</table>';
}
function shZoneLine(it) {      // 一行小字:这套房的高中 · 初中 · 小学
  const z = it.zones || [];
  return ['高中', '初中', '小学'].map(lv => { const ss = SH.schools.filter(s => s.level === lv && z.includes(s.id)); return ss.length ? '<span style="color:' + SH_LV[lv][1] + '">' + SH_LV[lv][0] + '</span> ' + ss.map(s => esc(shShort(s.name))).join(' / ') : ''; }).filter(Boolean).join('<span style="color:#cbd5e1"> · </span>');
}
function shDraw() { if (SH.view === 'rank') shRenderRank(); else shRenderTable(); }
function shSet(k, v) { SH[k] = v; SH.page = 0; if (k === 'view') shRender(); else shDraw(); }
function shSearch(v) { SH.q = v || ''; SH.page = 0; shDraw(); }
function shSort(k) { if (SH.sort === k) SH.dir = -SH.dir; else { SH.sort = k; SH.dir = (k === 'price' || k === 'avm') ? 1 : -1; } SH.page = 0; shRenderTable(); }
function shPage(d) { SH.page = Math.max(0, SH.page + d); shRenderTable(); const c = document.querySelector('#root .content'); if (c) c.scrollTop = 0; }

function shRender() {
  const root = document.getElementById('root'); if (!root) return;
  if (!SH.items.length) {
    root.innerHTML = SH_PUB ? '<div class=content><div class=empty>还没有发布房源，过几天再来看看。</div></div>' : '<div class=content><div class=empty>还没有数据。<br>在采集用的 Chrome 里打开挂牌网站 的任意页面，点插件弹窗「学区房」面板的「采集：校网列表 + 新房源详情」。</div></div>';
    return;
  }
  const liveItems = SH.items.filter(x => x.status === '在售');
  const cnt = id => liveItems.filter(x => shIn(x, id)).length;      // 在已选的基础上再加上这所,还剩多少套在售
  const row = s => { const on = SH.sel.includes(s.id), n = cnt(s.id), lv = SH_LV[s.level] || SH_LV['高中'];
    return '<div class="acc' + (on ? ' active' : '') + '" onclick="shPick(' + s.id + ')" style="padding-top:6px;padding-bottom:6px' + (!n && !on ? ';opacity:.5' : '') + '" title="' + esc(s.name) + (s.on || SH_PUB ? '' : '（没有翻这所学校的列表，数字来自别的学校列表里采到、网站说明点名属于它的房子）') + '">'
      + '<div style="width:22px;height:22px;border-radius:6px;background:' + (on ? lv[1] : lv[2]) + ';color:' + (on ? '#fff' : lv[1]) + ';font-size:11.5px;font-weight:700;display:flex;align-items:center;justify-content:center;flex:0 0 auto">' + (on ? '✓' : lv[0]) + '</div>'
      + '<div class=nm style="font-size:13px">' + esc(shShort(s.name)) + (s.on || SH_PUB ? '' : ' <span style="font-size:10.5px;color:#94a3b8;font-weight:400">未翻列表</span>') + '</div><div class=ct>' + n + '</div></div>'; };
  const live = liveItems.length;
  const areas = []; SH.schools.forEach(s => { if (!areas.includes(s.area)) areas.push(s.area); });
  const side = '<div class="acc' + (!SH.sel.length ? ' active' : '') + '" onclick="shPick(0)"><div style="width:34px;height:34px;border-radius:8px;background:#eef2ff;color:#4338ca;display:flex;align-items:center;justify-content:center;flex:0 0 auto">' + ic('school', 17) + '</div><div class=nm>全部学区</div><div class=ct>' + live + '</div></div>'
    + '<div style="font-size:11.5px;color:#94a3b8;padding:6px 14px 2px;line-height:1.6">可以多选：选一所高中、再点初中和小学，只看同时在这几个校网里的房子；右边的数字是加上它以后还剩几套在售。</div>'
    + areas.map(a => { const ss = SH.schools.filter(s => s.area === a), ids = ss.map(s => s.id), fold = shFolded(a), n = liveItems.filter(x => (x.zones || []).some(z => ids.includes(z))).length;
        return '<div onclick="shFold(\'' + esc(a) + '\')" style="cursor:pointer;font-size:12.5px;color:#475569;font-weight:700;padding:12px 14px 4px;display:flex;justify-content:space-between"><span>' + (fold ? '▸ ' : '▾ ') + esc(a) + '</span><span style="font-weight:400;color:#94a3b8">' + n + ' 套在售</span></div>'
          + (fold ? '' : ['高中', '初中', '小学'].map(lv => { const g = ss.filter(s => s.level === lv); return g.length ? '<div style="font-size:11px;color:#94a3b8;padding:6px 14px 2px">' + lv + '</div>' + g.map(row).join('') : ''; }).join('')); }).join('');
  const curs = SH.schools.filter(s => SH.sel.includes(s.id));
  const cur = curs.length ? { area: [...new Set(curs.map(s => s.area))].join(' / '), name: curs.map(s => shShort(s.name)).join(' + ') + (curs.length > 1 ? '（同时在这 ' + curs.length + ' 个校网里）' : '') } : null;
  const oldSide = root.querySelector('.shside'), sideTop = oldSide ? oldSide.scrollTop : 0;
  root.innerHTML = '<div class="side shside' + (SH.sideOpen ? ' open' : '') + '"><div class=shside-head><b>选学校</b><span onclick="shSide(0)">完成</span></div>' + side + '</div><div class="content shcontent">'
    + '<div class="toolbar shtoolbar"><h2>' + esc(cur ? cur.area + ' · ' + cur.name : '全部学区') + '</h2>'
    + '<span class="shm shpickbtn" onclick="shSide(1)">' + ic('school', 14) + ' 选学校' + (SH.sel.length ? ' · 已选 ' + SH.sel.length : '') + '</span>'
    + '<span style="display:inline-flex;background:#f1f5f9;border-radius:9px;padding:3px;margin-right:10px">' + [['rank', '排行榜'], ['list', '清单']].map(v =>
        '<span onclick="shSet(\'view\',\'' + v[0] + '\')" style="cursor:pointer;padding:5px 14px;border-radius:7px;font-size:13px;font-weight:600;' + (SH.view === v[0] ? 'background:#fff;color:#0f172a;box-shadow:0 1px 2px rgba(0,0,0,.08)' : 'color:#64748b') + '">' + v[1] + '</span>').join('') + '</span>'
    + '<input class=search placeholder="' + (SH_PUB ? '搜索地址 / 区…' : '搜索地址 / 区 / 中介 / 卖点…') + '" value="' + esc(SH.q) + '" oninput="shSearch(this.value)"></div>'
    + '<div id=shov class=shov onclick="if(event.target.tagName!==\'A\')this.classList.toggle(\'open\')" style="font-size:12.5px;color:#64748b;margin:0 0 10px"></div>'
    + '<div id=shfilter style="display:flex;gap:6px;margin:2px 0 12px;flex-wrap:wrap;align-items:center"></div>'
    + '<div id=shtable></div></div>';
  const ns = root.querySelector('.shside'); if (ns && sideTop) ns.scrollTop = sideTop;
  shDraw();
}

// ---- 排行榜:同一所学校、同一个价位段里按评分卡的综合分排 ----
function shBar(v, w) {   // 0–10 的小横条
  const c = v >= 7.5 ? '#16a34a' : v >= 5.5 ? '#ca8a04' : '#dc2626';
  return '<span style="display:inline-block;width:' + (w || 46) + 'px;height:6px;border-radius:3px;background:#e2e8f0;vertical-align:middle;margin-right:5px"><i style="display:block;height:100%;border-radius:3px;width:' + Math.max(0, Math.min(100, v * 10)) + '%;background:' + c + '"></i></span>';
}
function shRenderRank() {
  const fb = document.getElementById('shfilter'), box = document.getElementById('shtable'), ovb = document.getElementById('shov'); if (!fb || !box) return;
  const base = SH.items.filter(it => shIn(it) && it.score && !it.score.out);
  const scored = SH.items.filter(it => it.score).length, noDetail = base.filter(it => !it.detail_at).length;
  const outN = SH.items.filter(it => it.score && it.score.out && shIn(it)).length;
  if (ovb) ovb.innerHTML = SH_PUB ? '共 <b>' + base.length + '</b> 套有评分 · 综合分 = 五个维度加权（' + SH_DIMS.map(x => x[1] + ' ' + x[2]).join('、') + '）再减红旗扣分；价格不进评分，只用来分段。名次是在本页这些房源里排的。'
    : !scored ? '还没有评分。详情采到一批后会自动评分。'
    : '进榜 <b>' + base.length + '</b> 套（另有 ' + outN + ' 套不进榜：已下架、打包或重复挂牌、空地、校网未确认）'
      + (noDetail ? ' · 其中 <b style="color:#b45309">' + noDetail + '</b> 套详情还没采，多数项按中间分算，排名会变' : '')
      + ' · 综合分 = 五个维度加权（' + SH_DIMS.map(x => x[1] + ' ' + x[2]).join('、') + '）再减红旗扣分；价格不进评分，只用来分段'
      + (SH.prev ? ' · <span style="color:#4338ca">名次和分数旁的小字是和改参数之前比的变化</span> <a href="javascript:void(0)" onclick="SH.prev=null;shRenderRank()" style="color:#94a3b8">清除对比</a>' : '');
  const cnt = k => base.filter(it => it.score.band === k).length;
  if (SH_PUB && !cnt(SH.band)) { const b0 = SH_BANDS.find(b => cnt(b[0])); if (b0) SH.band = b0[0]; }      // 公开页:当前价位段没有房源就跳到第一个有的
  const chip = (key, k, lab, n, dark) => '<span onclick="shSet(\'' + key + '\',\'' + k + '\')" style="cursor:pointer;padding:5px 12px;border-radius:8px;font-size:13px;font-weight:600;'
    + (SH[key] === k ? 'background:' + (dark || '#4338ca') + ';color:#fff' : 'background:#f1f5f9;color:#475569') + '">' + lab + (n == null ? '' : ' <span style="opacity:.65;font-weight:400">' + n + '</span>') + '</span>';
  const lab = t => '<span style="font-size:12.5px;color:#94a3b8;margin:0 2px 0 8px">' + t + '</span>';
  fb.className = '';
  fb.innerHTML = '<div class=shfg><span style="font-size:12.5px;color:#94a3b8;margin-right:2px">价位段</span>' + SH_BANDS.map(b => chip('band', b[0], b[1], cnt(b[0]))).join('') + '</div>'
    + '<div class=shfg>' + lab('排序') + chip('rsort', 'total', '综合分', null, '#0f172a') + SH_DIMS.slice(0, 5).map(d => chip('rsort', d[0], d[1], null, '#0f172a')).join('') + '</div>'
    + (SH_PUB ? '' : (SH.canPub ? '<span onclick="shPubSync()" class=shparambtn style="cursor:pointer;margin-left:auto;padding:5px 12px;border-radius:8px;font-size:13px;font-weight:600;background:#ecfdf5;color:#166534">公开页 ' + SH.items.filter(x => x.pub).length + ' 套 · 同步</span>' : '')
      + '<span onclick="shParams(\'score\')" class=shparambtn style="cursor:pointer;margin-left:auto;padding:5px 12px;border-radius:8px;font-size:13px;font-weight:600;background:#eef2ff;color:#4338ca">评分参数</span>');
  const q = SH.q.trim().toLowerCase();
  let rows = base.filter(it => it.score.band === SH.band);
  if (q) rows = rows.filter(it => [it.address, it.suburb, it.office_name, it.agent_name, it.teaser, it.id, (it.ai || {}).summary].join(' ').toLowerCase().includes(q));
  if (!rows.length) { box.innerHTML = '<div class=empty>这个价位段还没有进榜的房源</div>'; return; }
  const val = it => SH.rsort === 'total' ? (it.score.total || 0) : ((it.score.dims || {})[SH.rsort] || 0);
  rows = rows.slice().sort((a, b) => val(b) - val(a) || (b.score.total || 0) - (a.score.total || 0));
  if (shMob()) {      // 手机:一套一张卡片
    box.innerHTML = '<div style="margin:6px 0 8px;font-size:12.5px;color:#94a3b8">' + esc((SH_BANDS.find(b => b[0] === SH.band) || [])[1] || '') + ' · 共 ' + rows.length + ' 套</div>' + rows.map((it, i) => {
      const s = it.score, dv = it.drv || {}, d = s.dims || {}, tot = s.total, col = tot >= 70 ? '#166534' : tot >= 58 ? '#b45309' : '#64748b';
      const facts = [(it.beds != null ? it.beds + ' 卧' : ''), (it.baths != null ? it.baths + ' 浴' : ''), (dv.floor_area ? '建 ' + Math.round(dv.floor_area) + '㎡' : ''), (dv.land_area ? '地 ' + Math.round(dv.land_area) + '㎡' : ''), (dv.year ? (dv.is_new ? '新建' : dv.year + ' 年') : '')].filter(Boolean).join(' · ');
      const sum = (it.ai || {}).summary || it.teaser || '';
      return '<div class=shc onclick="shDetail(\'' + _srcEsc(it.id) + '\')"><div class=shc-top>'
        + '<div class=shc-img>' + (it.cover ? '<img loading=lazy src="' + esc(shImg(it.cover, 1)) + '">' : '') + '<b class="shc-rank' + (i < 3 ? ' top' : '') + '">' + (i + 1) + '</b></div>'
        + '<div class=shc-main><div class=shc-addr>' + esc(it.address || '') + '</div><div class=shc-sub>' + esc(facts) + '</div>'
        + '<div class=shc-price><b>$' + shWan(s.ref_price) + '</b> <span>' + esc(s.ref_src || '') + '</span></div>' + shDelta(it, i + 1, 'rank') + '</div>'
        + '<div class=shc-score><b style="color:' + col + '">' + tot + '</b><span>综合分</span>' + shDelta(it, 0, 'total') + '</div></div>'
        + '<div class=shc-dims>' + SH_DIMS.map(x => { const v = d[x[0]], c = v >= 7.5 ? '#16a34a' : v >= 5.5 ? '#ca8a04' : '#dc2626';
            return '<div><span>' + x[1] + '</span><i><u style="width:' + Math.max(0, Math.min(100, (v || 0) * 10)) + '%;background:' + c + '"></u></i><b>' + (v != null ? v : '—') + '</b></div>'; }).join('') + '</div>'
        + (sum ? '<div class=shc-sum>' + esc(sum) + '</div>' : '')
        + (it.detail_at ? '' : '<div class=shc-warn>详情还没采，多数项按中间分</div>')
        + (s.pens || []).map(p => '<div class=shc-pen>−' + p.pts + ' ' + esc(p.note || '') + '</div>').join('')
        + (s.flags ? '<div class=shc-sub>另有 ' + s.flags + ' 条提示</div>' : '') + '</div>';
    }).join('');
    return;
  }
  const th = t => '<th style="text-align:left;padding:9px 10px;font-size:12px;color:#64748b;font-weight:600;white-space:nowrap;position:sticky;top:0;background:#f8fafc;border-bottom:1px solid #e2e8f0">' + t + '</th>';
  const td = (h, extra) => '<td style="padding:9px 10px;font-size:13px;color:#334155;vertical-align:top;border-bottom:1px solid #f1f5f9;' + (extra || '') + '">' + h + '</td>';
  const body = rows.map((it, i) => {
    const s = it.score, dv = it.drv || {}, d = s.dims || {};
    const tot = s.total, col = tot >= 70 ? '#166534' : tot >= 58 ? '#b45309' : '#64748b';
    const pens = (s.pens || []).map(p => '<div style="font-size:11.5px;color:#b91c1c;line-height:1.5">−' + p.pts + ' ' + esc(p.note || '') + '</div>').join('');
    const facts = [(it.beds != null ? it.beds + ' 卧' : ''), (it.baths != null ? it.baths + ' 浴' : ''), (dv.floor_area ? '建 ' + Math.round(dv.floor_area) + '㎡' : ''), (dv.land_area ? '地 ' + Math.round(dv.land_area) + '㎡' : ''), (dv.year ? (dv.is_new ? '新建' : dv.year + ' 年') : '')].filter(Boolean).join(' · ');
    return '<tr onclick="shDetail(\'' + _srcEsc(it.id) + '\')" style="cursor:pointer">'
      + td('<b style="font-size:15px;color:' + (i < 3 ? '#4338ca' : '#94a3b8') + '">' + (i + 1) + '</b>' + shDelta(it, i + 1, 'rank'), 'white-space:nowrap')
      + td('<div style="display:flex;gap:10px;align-items:flex-start">'
        + (it.cover ? '<img loading=lazy src="' + esc(shImg(it.cover, 1)) + '" style="width:112px;height:80px;object-fit:cover;border-radius:8px;flex:0 0 auto;background:#f1f5f9">' : '<div style="width:112px;height:80px;border-radius:8px;flex:0 0 auto;background:#f1f5f9"></div>')
        + '<div style="min-width:220px;max-width:400px"><div style="font-weight:600;color:#0f172a;line-height:1.45">' + esc(it.address || '') + '</div>'
        + '<div style="font-size:11.5px;color:#64748b;margin-top:2px">' + esc(facts) + '</div>'
        + '<div style="font-size:11.5px;color:#94a3b8;margin-top:2px;line-height:1.5">' + esc((it.ai || {}).summary || it.teaser || '') + '</div>'
        + (it.detail_at ? '' : '<div style="font-size:11.5px;color:#b45309;margin-top:2px">详情还没采，多数项按中间分</div>') + '</div></div>')
      + td('<b style="font-size:20px;color:' + col + '">' + tot + '</b>' + shDelta(it, 0, 'total') + (s.base !== tot ? '<div style="font-size:11px;color:#94a3b8">扣分前 ' + s.base + '</div>' : ''), 'white-space:nowrap')
      + td(SH_DIMS.map(x => '<div style="font-size:11.5px;color:#475569;line-height:1.75;white-space:nowrap">' + shBar(d[x[0]] || 0) + x[1] + ' ' + (d[x[0]] != null ? d[x[0]] : '—') + '</div>').join(''), 'white-space:nowrap')
      + td('<b style="color:#0f172a">$' + shWan(s.ref_price) + '</b><div style="font-size:11.5px;color:#94a3b8;margin-top:1px">' + esc(s.ref_src || '') + '</div><div style="font-size:11.5px;color:#64748b;margin-top:3px;max-width:150px">' + esc(it.price_display || '') + '</div>', 'white-space:nowrap')
      + td((pens || '<span style="color:#cbd5e1">无</span>') + (s.flags ? '<div style="font-size:11.5px;color:#94a3b8;margin-top:2px">另有 ' + s.flags + ' 条提示</div>' : ''), 'max-width:260px') + '</tr>';
  }).join('');
  box.innerHTML = '<div style="margin:8px 0;font-size:12.5px;color:#94a3b8">' + esc((SH_BANDS.find(b => b[0] === SH.band) || [])[1] || '') + ' · 共 ' + rows.length + ' 套</div>'
    + '<div style="overflow:auto;border:1px solid #eef0f3;border-radius:10px;background:#fff"><table style="border-collapse:collapse;width:100%"><thead><tr>'
    + th('名次') + th('房源') + th('综合分') + th('五个维度（0–10）') + th('参考价') + th('红旗扣分') + '</tr></thead><tbody>' + body + '</tbody></table></div>';
}

function shPriceOk(it) {
  if (SH.price === 'all') return true;
  const p = shRef(it); if (p == null) return SH.price === 'na';
  return SH.price === 'a' ? p <= 1e6 : SH.price === 'b' ? (p > 1e6 && p <= 1.5e6) : SH.price === 'c' ? (p > 1.5e6 && p <= 2e6) : SH.price === 'd' ? p > 2e6 : false;
}
function shRenderTable() {
  const fb = document.getElementById('shfilter'), box = document.getElementById('shtable'), ovb = document.getElementById('shov'); if (!fb || !box) return;
  const o = SH.ov;
  if (ovb) ovb.innerHTML = SH_PUB ? '共 <b>' + SH.items.length + '</b> 套 · 信息整理自公开挂牌资料和政府公开数据，以中介和官方记录为准' : '在售 <b>' + (o.live || 0) + '</b> 套 · 详情已采 <b>' + (o.detail_done || 0) + '</b>、待采 ' + (o.detail_todo || 0)
    + (o.detail_shelved ? '、多次打不开已搁置 ' + o.detail_shelved : '')
    + ' · 图片已下 ' + (o.photos_done || 0) + ' 套' + (o.photos_pending ? '、待下 ' + o.photos_pending : '')
    + (o.last_scan ? ' · 上次翻完列表 ' + esc(String(o.last_scan.at || '').replace('T', ' ').slice(5, 16)) + '（见到 ' + o.last_scan.seen + '/' + o.last_scan.total + ' 套' + (o.last_scan.marked ? '，标记下架 ' + o.last_scan.gone : '，不足九成未标记下架') + '）' : ' · 还没完整翻完过一轮列表');
  const base = SH.items.filter(it => shIn(it));
  const week = Date.now() - 7 * 864e5;
  const stOk = it => SH.st === 'all' || (SH.st === 'live' ? it.status === '在售' : SH.st === 'sold' ? it.status === '已售' : it.status === '已下架');
  const bedOk = it => SH.beds === 'all' || (SH.beds === '2' ? (it.beds || 0) <= 2 : SH.beds === '5' ? (it.beds || 0) >= 5 : it.beds === +SH.beds);
  const titOk = it => SH.title === 'all' || shTitleKind(it.title_type) === SH.title;
  const flagOk = it => SH.flag === 'all' || (SH.flag === 'pub' ? !!it.pub : SH.flag === 'new' ? (it.listed_at && new Date(it.listed_at + 'T00:00:00') >= week) : SH.flag === 'drop' ? shDrop(it) > 0 : SH.flag === 'video' ? !!(it.video_url || it.has_video || it.three_d) : false);
  const subOk = it => !SH.suburb || it.suburb === SH.suburb;
  const chip = (key, k, lab, n, dark) => '<span onclick="shSet(\'' + key + '\',\'' + k + '\')" style="cursor:pointer;padding:5px 12px;border-radius:8px;font-size:13px;font-weight:600;'
    + (SH[key] === k ? 'background:' + (dark || '#4338ca') + ';color:#fff' : 'background:#f1f5f9;color:#475569') + '">' + lab + (n == null ? '' : ' <span style="opacity:.65;font-weight:400">' + n + '</span>') + '</span>';
  const lab = t => '<span style="font-size:12.5px;color:#94a3b8;margin:0 2px 0 8px">' + t + '</span>';
  const scope = base.filter(it => stOk(it) && bedOk(it) && titOk(it) && flagOk(it) && subOk(it));
  const cnt = k => { const keep = SH.price; SH.price = k; const n = scope.filter(shPriceOk).length; SH.price = keep; return n; };
  const subs = {}; base.filter(stOk).forEach(it => { if (it.suburb) subs[it.suburb] = (subs[it.suburb] || 0) + 1; });
  const nOn = ['price', 'beds', 'title', 'flag'].filter(k => SH[k] !== 'all').length + (SH.st !== 'live' ? 1 : 0) + (SH.suburb ? 1 : 0);
  const fbtn = '<span class="shm shfbtn" onclick="shFilt()">筛选和排序' + (nOn ? ' · 已选 ' + nOn + ' 项' : '') + (SH.fopen ? ' ▴' : ' ▾') + '</span>';
  fb.className = SH.fopen ? '' : 'shfc';
  fb.innerHTML = fbtn + '<div class=shfg><span style="font-size:12.5px;color:#94a3b8;margin-right:2px">参考价</span>'
    + chip('price', 'all', '全部', cnt('all')) + chip('price', 'a', '≤ 100 万', cnt('a')) + chip('price', 'b', '100–150 万', cnt('b')) + chip('price', 'c', '150–200 万', cnt('c')) + chip('price', 'd', '> 200 万', cnt('d'))
    + '</div><div class=shfg>' + lab('卧室') + chip('beds', 'all', '全部', null, '#0f172a') + chip('beds', '2', '≤2', null, '#0f172a') + chip('beds', '3', '3', null, '#0f172a') + chip('beds', '4', '4', null, '#0f172a') + chip('beds', '5', '5+', null, '#0f172a')
    + '</div><div class=shfg>' + lab('地契') + chip('title', 'all', '全部', null, '#0f172a') + chip('title', 'freehold', '永久产权', null, '#0f172a') + chip('title', 'cross', '交叉租赁', null, '#0f172a') + chip('title', 'unit', '单元产权', null, '#0f172a')
    + '</div><div class=shfg>' + lab('只看') + chip('flag', 'all', '全部', null, '#0f172a') + chip('flag', 'new', '本周新上', null, '#0f172a') + chip('flag', 'drop', '降过价', null, '#0f172a') + (SH_PUB ? '' : chip('flag', 'video', '有视频', null, '#0f172a')) + (SH.canPub ? chip('flag', 'pub', '已发布', null, '#166534') : '')
    + '</div><div class=shfg>' + lab('状态') + chip('st', 'live', '在售', null, '#0f172a') + chip('st', 'sold', '已售', null, '#0f172a') + chip('st', 'gone', '已下架', null, '#0f172a') + chip('st', 'all', '全部', null, '#0f172a')
    + '</div><div class=shfg>' + lab('区') + '<select onchange="shSet(\'suburb\',this.value)" style="padding:5px 8px;border-radius:8px;border:1px solid #e2e8f0;font-size:13px;color:#334155;background:#fff"><option value="">全部</option>'
    + Object.keys(subs).sort((a, b) => subs[b] - subs[a]).map(r => '<option value="' + esc(r) + '"' + (SH.suburb === r ? ' selected' : '') + '>' + esc(r) + ' ' + subs[r] + '</option>').join('') + '</select>' + '</div>'
    + '<div class="shfg shm">' + lab('排序') + [['listed', '上市'], ['price', '标价'], ['avm', '网站估价'], ['floor', '建面']].filter(x => !(SH_PUB && x[0] === 'avm')).map(x => '<span onclick="shSort(\'' + x[0] + '\')" style="cursor:pointer;padding:5px 12px;border-radius:8px;font-size:13px;font-weight:600;'
        + (SH.sort === x[0] ? 'background:#0f172a;color:#fff' : 'background:#f1f5f9;color:#475569') + '">' + x[1] + (SH.sort === x[0] ? (SH.dir > 0 ? ' ↑' : ' ↓') : '') + '</span>').join('') + '</div>';
  const q = SH.q.trim().toLowerCase();
  let rows = scope.filter(shPriceOk);
  if (q) rows = rows.filter(it => [it.address, it.suburb, it.district, it.office_name, it.agent_name, it.teaser, it.id].join(' ').toLowerCase().includes(q));
  if (!rows.length) { box.innerHTML = '<div class=empty>没有匹配的房源</div>'; return; }
  const inf = () => SH.dir > 0 ? Infinity : -Infinity;
  const key = { listed: it => it.listed_at || '', price: it => shRef(it) == null ? inf() : shRef(it), avm: it => it.avm == null ? inf() : it.avm,
    land: it => it.land_area == null ? inf() : it.land_area, floor: it => it.floor_area == null ? inf() : it.floor_area }[SH.sort];
  rows = rows.slice().sort((a, b) => { const x = key(a), y = key(b); return (x < y ? -1 : x > y ? 1 : 0) * SH.dir; });
  const pages = Math.ceil(rows.length / SH_PAGE); if (SH.page >= pages) SH.page = pages - 1;
  const shown = rows.slice(SH.page * SH_PAGE, (SH.page + 1) * SH_PAGE);
  if (shMob()) {      // 手机:一套一张卡片
    const pg = pages > 1 ? '<div class=shpager><span onclick="shPage(-1)" style="' + (SH.page ? '' : 'opacity:.4;pointer-events:none') + '">上一页</span><i>第 ' + (SH.page + 1) + ' / ' + pages + ' 页 · 共 ' + rows.length + ' 套</i><span onclick="shPage(1)" style="' + (SH.page < pages - 1 ? '' : 'opacity:.4;pointer-events:none') + '">下一页</span></div>'
      : '<div style="margin:6px 0 8px;font-size:12.5px;color:#94a3b8">共 ' + rows.length + ' 套</div>';
    const pl = (t, c, bg) => '<span style="font-size:11px;padding:1px 6px;border-radius:5px;color:' + c + ';background:' + bg + ';margin-right:4px;white-space:nowrap">' + t + '</span>';
    box.innerHTML = pg + shown.map(it => {
      const days = shDays(it), drop = shDrop(it), ref = shRef(it), tk = shTitleKind(it.title_type);
      const notIn = SH.schools.filter(s => (it.schools || []).includes(s.id) && it.zone_ok && it.zone_ok[s.id] === false).length > 0;
      const marks = (it.pub && !SH_PUB ? pl('已发布', '#166534', '#bbf7d0') : '') + (it.status !== '在售' ? pl(it.status, '#64748b', '#f1f5f9') : '') + (days != null && days <= 7 && it.status === '在售' ? pl('新上', '#166534', '#dcfce7') : '')
        + (it.video_url || it.has_video ? pl('视频', '#1e40af', '#dbeafe') : '') + (it.three_d ? pl('3D', '#1e40af', '#dbeafe') : '') + (notIn ? pl('网站说明里没提这所学校', '#991b1b', '#fee2e2') : '');
      const facts = [(it.beds != null ? it.beds + ' 卧' : ''), (it.baths != null ? it.baths + ' 浴' : ''), (it.cars != null ? it.cars + ' 车' : ''), (it.floor_area ? '建 ' + Math.round(it.floor_area) + '㎡' : ''), (it.land_area ? '地 ' + Math.round(it.land_area) + '㎡' : '')].filter(Boolean).join(' · ');
      const price = it.status === '已售' ? '<b style="color:#166534">' + (it.sale && it.sale.price ? '成交 ' + shMoney(it.sale.price) : '成交价未公开') + '</b> <span>' + esc((it.sale || {}).date || '') + '</span>' : '<b>' + esc(it.price_display || '未标价') + '</b>';
      const line2 = [(ref ? '参考价 $' + shWan(ref) : ''), (drop ? '<span style="color:#b91c1c">降了 ' + drop + '%</span>' : ''), (it.avm ? '网站估价 $' + shWan(it.avm) : ''), (it.rv ? '政府估值 $' + shWan(it.rv) : '')].filter(Boolean).join(' · ');
      const line3 = [esc(it.suburb || ''), esc(it.category || ''), (tk ? (tk === 'other' ? esc(it.title_type) : SH_TITLE_CN[tk]) : (it.detail_at ? '' : '地契待采')), (it.listed_at ? esc(it.listed_at) + ' 上市，挂了 ' + days + ' 天' : '')].filter(Boolean).join(' · ');
      return '<div class=shc onclick="shDetail(\'' + _srcEsc(it.id) + '\')"><div class=shc-top>'
        + '<div class=shc-img>' + (it.cover ? '<img loading=lazy src="' + esc(shImg(it.cover, 1)) + '">' : '') + '</div>'
        + '<div class=shc-main><div class=shc-addr>' + esc(it.address || '') + '</div>' + (facts ? '<div class=shc-sub>' + facts + '</div>' : '') + '<div class=shc-price>' + price + '</div>' + (marks ? '<div style="margin-top:3px;line-height:1.7">' + marks + '</div>' : '') + '</div></div>'
        + (line2 ? '<div class=shc-line>' + line2 + '</div>' : '') + (line3 ? '<div class=shc-line>' + line3 + '</div>' : '')
        + ((it.zones || []).length ? '<div class=shc-line>' + shZoneLine(it) + '</div>' : '')
        + (it.teaser ? '<div class=shc-sum>' + esc(it.teaser) + '</div>' : '') + '</div>';
    }).join('') + (pages > 1 ? pg : '');
    return;
  }
  const th = (t, k) => '<th' + (k ? ' onclick="shSort(\'' + k + '\')"' : '') + ' style="text-align:left;padding:9px 10px;font-size:12px;color:#64748b;font-weight:600;white-space:nowrap;position:sticky;top:0;background:#f8fafc;border-bottom:1px solid #e2e8f0' + (k ? ';cursor:pointer' : '') + '">'
    + t + (k ? (SH.sort === k ? (SH.dir > 0 ? ' ↑' : ' ↓') : ' <span style="color:#cbd5e1">↕</span>') : '') + '</th>';
  const td = (h, extra) => '<td style="padding:9px 10px;font-size:13px;color:#334155;vertical-align:top;border-bottom:1px solid #f1f5f9;' + (extra || '') + '">' + h + '</td>';
  const dim = s => '<span style="color:#cbd5e1">' + s + '</span>';
  const pill = (t, c, bg) => '<span style="font-size:11px;padding:1px 6px;border-radius:5px;color:' + c + ';background:' + bg + ';margin-right:4px">' + t + '</span>';
  const body = shown.map(it => {
    const days = shDays(it), drop = shDrop(it), ref = shRef(it), tk = shTitleKind(it.title_type);
    const notIn = SH.schools.filter(s => (it.schools || []).includes(s.id) && it.zone_ok && it.zone_ok[s.id] === false).length > 0;
    const marks = (it.pub && !SH_PUB ? pill('已发布', '#166534', '#bbf7d0') : '') + (it.status !== '在售' ? pill(it.status, '#64748b', '#f1f5f9') : '') + (days != null && days <= 7 && it.status === '在售' ? pill('新上', '#166534', '#dcfce7') : '')
      + (it.video_url || it.has_video ? pill('视频', '#1e40af', '#dbeafe') : '') + (it.three_d ? pill('3D', '#1e40af', '#dbeafe') : '') + (notIn ? pill('网站说明里没提这所学校', '#991b1b', '#fee2e2') : '');
    return '<tr onclick="shDetail(\'' + _srcEsc(it.id) + '\')" style="cursor:pointer">'
      + td('<div style="display:flex;gap:10px;align-items:flex-start">'
        + (it.cover ? '<img loading=lazy src="' + esc(shImg(it.cover, 1)) + '" style="width:120px;height:86px;object-fit:cover;border-radius:8px;flex:0 0 auto;background:#f1f5f9">' : '<div style="width:120px;height:86px;border-radius:8px;flex:0 0 auto;background:#f1f5f9"></div>')
        + '<div style="min-width:230px;max-width:420px"><div style="font-weight:600;color:#0f172a;line-height:1.45">' + esc(it.address || '') + '</div>'
        + (marks ? '<div style="margin-top:3px">' + marks + '</div>' : '')
        + ((it.zones || []).length ? '<div style="margin-top:2px;font-size:11.5px;color:#64748b">' + shZoneLine(it) + '</div>' : '')
        + '<div style="font-size:11.5px;color:#94a3b8;margin-top:3px;line-height:1.5">' + esc(it.teaser || '') + '</div></div></div>')
      + td(esc(it.suburb || '') + (it.category ? '<div style="font-size:11.5px;color:#94a3b8;margin-top:1px">' + esc(it.category) + '</div>' : ''), 'white-space:nowrap')
      + td((it.beds != null ? '<b style="color:#0f172a">' + it.beds + '</b> 卧' : dim('—')) + (it.baths != null ? ' · ' + it.baths + ' 浴' : '') + (it.cars != null ? ' · ' + it.cars + ' 车' : ''), 'white-space:nowrap')
      + td((it.floor_area ? '建 ' + Math.round(it.floor_area) + '㎡' : dim('建 —')) + '<div style="font-size:12.5px;margin-top:1px">' + (it.land_area ? '地 ' + Math.round(it.land_area) + '㎡' : dim('地 —')) + '</div>', 'white-space:nowrap')
      + td((it.status === '已售' ? '<b style="color:#166534">' + (it.sale && it.sale.price ? '成交 ' + shMoney(it.sale.price) : '成交价未公开') + '</b><div style="font-size:11.5px;color:#64748b">' + esc((it.sale || {}).date || '') + '</div>'
                                   : '<span style="color:#0f172a">' + esc(it.price_display || '未标价') + '</span>')
        + (ref ? '<div style="font-size:11.5px;color:#94a3b8;margin-top:1px">参考价 $' + shWan(ref) + '</div>' : '')
        + (drop ? '<div style="font-size:11.5px;color:#b91c1c;margin-top:1px">参考价降了 ' + drop + '%</div>' : ''), 'max-width:190px')
      + td((it.avm ? '$' + shWan(it.avm) : dim('—')) + (it.rv ? '<div style="font-size:11.5px;color:#94a3b8;margin-top:1px">政府估值 $' + shWan(it.rv) + '</div>' : ''), 'white-space:nowrap')
      + td(tk ? SH_TITLE_CN[tk] + (tk === 'other' ? '<div style="font-size:11.5px;color:#94a3b8">' + esc(it.title_type) + '</div>' : '') : dim(it.detail_at ? '—' : '待采'), 'white-space:nowrap')
      + td(it.listed_at ? esc(it.listed_at) + '<div style="font-size:11.5px;color:#94a3b8;margin-top:1px">挂了 ' + days + ' 天</div>' : dim('—'), 'white-space:nowrap') + '</tr>';
  }).join('');
  const pager = pages > 1 ? '<div style="display:flex;align-items:center;gap:10px;margin:10px 0;font-size:13px;color:#64748b">'
    + '<span onclick="shPage(-1)" style="cursor:pointer;padding:4px 12px;border-radius:7px;background:#f1f5f9;' + (SH.page ? '' : 'opacity:.4;pointer-events:none') + '">上一页</span>'
    + '第 ' + (SH.page + 1) + ' / ' + pages + ' 页（共 ' + rows.length + ' 套，每页 ' + SH_PAGE + '）'
    + '<span onclick="shPage(1)" style="cursor:pointer;padding:4px 12px;border-radius:7px;background:#f1f5f9;' + (SH.page < pages - 1 ? '' : 'opacity:.4;pointer-events:none') + '">下一页</span></div>'
    : '<div style="margin:8px 0;font-size:12.5px;color:#94a3b8">共 ' + rows.length + ' 套</div>';
  box.innerHTML = pager + '<div style="overflow:auto;border:1px solid #eef0f3;border-radius:10px;background:#fff"><table style="border-collapse:collapse;width:100%"><thead><tr>'
    + th('房源') + th('区') + th('户型') + th('面积', 'floor') + th('标价', 'price') + th(SH_PUB ? '政府估值' : '网站估价', SH_PUB ? '' : 'avm') + th('地契') + th('上市', 'listed') + '</tr></thead><tbody>' + body + '</tbody></table></div>' + (pages > 1 ? pager : '');
}

// ---- 详情弹窗:左边大图(可左右翻、下方缩略图条,可按房间跳),右边关键信息,下面卖点、描述、公开记录 ----
const SH_GAL = { files: [], i: 0 };
function shGalShow(i) {
  const n = SH_GAL.files.length; if (!n) return;
  SH_GAL.i = (i + n) % n;
  const f = SH_GAL.files[SH_GAL.i], img = document.getElementById('shGalMain'), a = document.getElementById('shGalLink'), c = document.getElementById('shGalCount');
  if (img) img.src = shImg(f.file);
  if (a) a.href = shImg(f.file);
  if (c) c.textContent = (SH_GAL.i + 1) + ' / ' + n + (f.kind === 'floor' ? ' · 户型图' : (f.room ? ' · ' + f.room : ''));
  document.querySelectorAll('#shGalStrip img').forEach((e, k) => { e.style.outline = k === SH_GAL.i ? '2px solid #4338ca' : 'none'; e.style.opacity = k === SH_GAL.i ? '1' : '.72'; if (k === SH_GAL.i && e.scrollIntoView) e.scrollIntoView({ block: 'nearest', inline: 'nearest' }); });
}
document.addEventListener('keydown', e => {   // 弹窗开着时,左右方向键翻图
  const m = document.getElementById('modal'); if (!m || !m.classList.contains('show') || !document.getElementById('shGalMain')) return;
  if (e.key === 'ArrowLeft') shGalShow(SH_GAL.i - 1); else if (e.key === 'ArrowRight') shGalShow(SH_GAL.i + 1);
});
let SH_GAL_T = null, SH_GAL_SW = 0;      // 手机上左右滑动翻图;刚滑过的那一下不算点击(不然会打开原图)
function shGalTouch(e, end) {
  const t = (end ? e.changedTouches : e.touches)[0]; if (!t) return;
  if (!end) { SH_GAL_T = { x: t.clientX, y: t.clientY }; return; }
  if (!SH_GAL_T) return;
  const dx = t.clientX - SH_GAL_T.x, dy = t.clientY - SH_GAL_T.y; SH_GAL_T = null;
  if (Math.abs(dx) > 36 && Math.abs(dx) > Math.abs(dy) * 1.3) { SH_GAL_SW = Date.now(); shGalShow(SH_GAL.i + (dx < 0 ? 1 : -1)); }
}
const SH_ROOM_CN = { living_room: '客厅', kitchen: '厨房', bedroom: '卧室', bathroom: '浴室', real_estate_exterior: '外观', aerial_shot: '航拍', floor_plan: '户型图', dining_room: '餐厅', garden: '花园', garage: '车库', other_room: '其它房间', other: '其它' };
function shGalHtml(it) {
  const keyOf = u => { const m = String(u || '').match(/\/([0-9a-f]{16,})\.\w+$/); return m ? m[1] : ''; };
  const room = {}; (it.image_groups || []).forEach(g => (g.images || []).forEach(u => { const k = keyOf(u); if (k && !room[k]) room[k] = SH_ROOM_CN[g.key] || g.label || ''; }));
  const fs = (it.photo_files || []).map(f => Object.assign({}, f, { room: room[f.key] || '' })); SH_GAL.files = fs; SH_GAL.i = 0;
  if (!fs.length) return '';
  const arrow = (d, side) => fs.length > 1 ? '<span onclick="event.preventDefault();event.stopPropagation();shGalShow(SH_GAL.i' + d + ')" style="position:absolute;' + side + ':10px;top:50%;transform:translateY(-50%);width:38px;height:38px;border-radius:50%;background:rgba(15,23,42,.55);color:#fff;display:flex;align-items:center;justify-content:center;font-size:20px;cursor:pointer;user-select:none">' + (d === '-1' ? '‹' : '›') + '</span>' : '';
  const more = (it.photos_n || 0) > fs.length ? '<span style="color:#b45309">共 ' + it.photos_n + ' 张，其余还在下载</span>' : '';
  const jumps = []; const seen = {};
  fs.forEach((f, k) => { const r = f.kind === 'floor' ? '户型图' : f.room; if (r && !seen[r]) { seen[r] = 1; jumps.push('<span onclick="shGalShow(' + k + ')" style="cursor:pointer;padding:2px 9px;border-radius:7px;background:#f1f5f9;color:#475569;font-size:12px">' + esc(r) + '</span>'); } });
  return '<div><a id=shGalLink class=shgal href="' + esc(shImg(fs[0].file)) + '" target="_blank" rel="noopener" title="点击看大图" ontouchstart="shGalTouch(event,0)" ontouchend="shGalTouch(event,1)" onclick="if(Date.now()-SH_GAL_SW<600)event.preventDefault()" style="position:relative;display:block;background:#f1f5f9;border-radius:10px;overflow:hidden;height:min(56vh,520px)">'
    + '<img id=shGalMain src="' + esc(shImg(fs[0].file)) + '" style="width:100%;height:100%;object-fit:contain;display:block">' + arrow('-1', 'left') + arrow('+1', 'right')
    + '<span id=shGalCount style="position:absolute;right:10px;bottom:10px;padding:2px 9px;border-radius:10px;background:rgba(15,23,42,.6);color:#fff;font-size:12px">1 / ' + fs.length + '</span></a>'
    + (fs.length > 1 ? '<div id=shGalStrip style="display:flex;gap:6px;overflow-x:auto;padding:8px 2px 4px">' + fs.map((f, k) =>
        '<img loading=lazy onclick="shGalShow(' + k + ')" src="' + esc(shImg(f.file, 1)) + '" style="width:92px;height:68px;object-fit:cover;border-radius:6px;flex:0 0 auto;cursor:pointer;background:#f1f5f9;outline-offset:1px;' + (k ? 'opacity:.72' : 'outline:2px solid #4338ca') + '">').join('') + '</div>' : '')
    + (jumps.length > 1 ? '<div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:4px">' + jumps.join('') + '</div>' : '')
    + (more ? '<div style="font-size:12px;margin-top:4px">' + more + '</div>' : '') + '</div>';
}

// 改参数前后的变化:名次(同一价位段、按综合分排时才比)和综合分
function shDelta(it, rank, what) {
  const p = SH.prev && SH.prev[it.id]; if (!SH.prev) return '';
  const tag = (t, c) => '<div style="font-size:11px;color:' + c + ';white-space:nowrap">' + t + '</div>';
  if (what === 'total') { if (!p) return ''; const d = Math.round((it.score.total - p.total) * 10) / 10; return d ? tag((d > 0 ? '+' : '') + d, d > 0 ? '#16a34a' : '#dc2626') : ''; }
  if (SH.rsort !== 'total' || SH.q.trim()) return '';
  if (!p || p.band !== it.score.band) return tag('新进这一段', '#4338ca');
  const d = p.rank - rank; return d ? tag((d > 0 ? '↑' : '↓') + Math.abs(d), d > 0 ? '#16a34a' : '#dc2626') : '';
}
function shRankSnap() {      // 记下现在每套在自己价位段里的名次和综合分
  const m = {}, by = {};
  SH.items.filter(it => it.score && !it.score.out).forEach(it => { (by[it.score.band] = by[it.score.band] || []).push(it); });
  Object.keys(by).forEach(b => by[b].sort((x, y) => (y.score.total || 0) - (x.score.total || 0)).forEach((it, i) => { m[it.id] = { band: b, rank: i + 1, total: it.score.total || 0 }; }));
  return m;
}

// ---- 评分参数面板:权重、分档、红旗扣分、价位段。说明(每组叫什么、有哪些项)由服务端给,这里只管画输入框 ----
const SHP = { d: null, v: null, dft: null, tab: 0, busy: false, kind: 'score' };
const SHP_KIND = { aipd: { url: '/api/aip/params?kind=direct', title: '企业评分参数', what: '保存后会把全部企业重算一遍（不到一秒，不花钱）。', after: r => { toast('已重算 ' + (r.scored || '') + ' 家企业'); loadAip(); } },
  aip: { url: '/api/aip/params', title: '基金评分参数', what: '保存后会把全部基金重算一遍（不到一秒，不花钱）。', after: r => { toast('已重算 ' + (r.scored || '') + ' 只基金'); loadAip(); } },
  score: { url: '/api/schoolhomes/params', title: '评分参数', what: '保存后会把全部房源重算一遍（几秒，不花钱），排行榜上会标出名次变化。' } };
const shpClone = o => JSON.parse(JSON.stringify(o));
function shpView(d, params) {     // 服务端的值 → 面板上显示的值(占比显示成百分数)
  const v = shpClone(params);
  d.schema.forEach(t => t.groups.forEach(g => { if (g.kind === 'share') Object.keys(v[g.key]).forEach(k => { v[g.key][k] = Math.round(v[g.key][k] * 1000) / 10; }); }));
  return v;
}
async function shParams(kind) {
  SHP.kind = SHP_KIND[kind] ? kind : 'score'; SHP.tab = 0;      // 这块面板是通用的:AIP 投资移民的基金评分参数也用它(kind = 'aip')
  const b = document.getElementById('modalBox'); if (!b) return;
  b.style.width = 'min(880px,96vw)'; b.style.maxWidth = '96vw'; b.style.maxHeight = '94vh'; b.style.overflowY = 'auto';
  b.scrollTop = 0;
  b.innerHTML = '<div style="padding:30px;text-align:center;color:#94a3b8">加载中…</div>';
  document.getElementById('modal').classList.add('show');
  let d = null; try { d = await api(SHP_KIND[SHP.kind].url); } catch (e) {}
  if (!d || !d.ok) { b.innerHTML = '<div style="padding:30px;text-align:center;color:#94a3b8">参数没取到</div>'; return; }
  SHP.d = d; SHP.v = shpView(d, d.params); SHP.dft = shpView(d, d.defaults); SHP.busy = false;
  shpRender();
}
const shpGet = (o, path) => path.split('.').reduce((a, k) => a == null ? a : a[k], o);
function shpInput(path, w, max) {
  const cur = shpGet(SHP.v, path), dft = shpGet(SHP.dft, path), diff = Number(cur) !== Number(dft);
  return '<input type=number step=any min=0' + (max != null ? ' max=' + max : '') + ' data-p="' + path + '" value="' + cur + '"' + (SHP.d.can_edit ? '' : ' disabled') + ' oninput="shpSet(this)"'
    + ' style="width:' + (w || 64) + 'px;padding:4px 6px;border:1px solid ' + (diff ? '#f59e0b' : '#e2e8f0') + ';border-radius:6px;font-size:13px;text-align:right;background:' + (diff ? '#fffbeb' : '#fff') + '">'
    + '<span data-d="' + path + '" style="font-size:11px;color:#b45309;margin-left:4px;' + (diff ? '' : 'display:none') + '">默认 ' + dft + '</span>';
}
function shpSet(el) {
  const path = el.dataset.p, ks = path.split('.'), last = ks.pop(), o = ks.reduce((a, k) => a[k], SHP.v);
  o[last] = el.value === '' ? '' : Number(el.value);
  const dft = shpGet(SHP.dft, path), diff = Number(o[last]) !== Number(dft) || el.value === '';
  el.style.borderColor = diff ? '#f59e0b' : '#e2e8f0'; el.style.background = diff ? '#fffbeb' : '#fff';
  const tip = document.querySelector('[data-d="' + path + '"]'); if (tip) tip.style.display = diff ? '' : 'none';
  shpSums();
}
function shpSums() {      // 权重和占比的合计,随改随算
  document.querySelectorAll('[data-sum]').forEach(e => {
    const g = SHP.v[e.dataset.sum], tot = Math.round(Object.keys(g).reduce((a, k) => a + (Number(g[k]) || 0), 0) * 10) / 10;
    e.innerHTML = '合计 <b style="color:' + (tot === 100 ? '#166534' : '#b45309') + '">' + tot + '</b>' + (tot === 100 ? '' : '，保存时按比例折成 100');
  });
  document.querySelectorAll('[data-cuts]').forEach(e => { const c = SHP.v[e.dataset.cuts];
    e.textContent = '分成 ' + (c.length + 1) + ' 段：' + [c[0] + ' 万以下'].concat(c.slice(1).map((x, i) => c[i] + '–' + x + ' 万'), [c[c.length - 1] + ' 万以上']).join(' / '); });
}
function shpRender() {
  const b = document.getElementById('modalBox'), d = SHP.d; if (!b || !d) return;
  const cell = (label, input) => '<div style="display:flex;align-items:center;gap:8px;padding:4px 0"><span class=shp-l style="flex:0 0 250px;font-size:13px;color:#334155">' + esc(label) + '</span>' + input + '</div>';
  const group = g => {
    let body = '';
    if (g.kind === 'weights' || g.kind === 'share') body = g.items.map(it => cell(it[1], shpInput(g.key + '.' + it[0], 64) + (g.kind === 'share' ? '<span style="font-size:12px;color:#94a3b8">%</span>' : ''))).join('')
      + '<div data-sum="' + g.key + '" class=shp-sum style="font-size:12px;color:#64748b;padding:4px 0 0 258px"></div>';
    else if (g.kind === 'map') body = g.items.map(it => cell(it[1], shpInput(g.key + '.' + it[0], 64, g.max || 10) + (g.max ? '' : '<span style="font-size:12px;color:#94a3b8">分</span>'))).join('');
    else if (g.kind === 'penalty') body = g.items.map(it => cell(it[1], '<span style="font-size:13px;color:#991b1b">−</span>' + shpInput(g.key + '.' + it[0], 64, 30) + '<span style="font-size:12px;color:#94a3b8">分</span>')).join('');
    else if (g.kind === 'scalars') body = g.items.map(it => cell(it[1], shpInput(it[0], 72, it[3]))).join('');
    else if (g.kind === 'cuts') body = '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:4px 0">' + SHP.v[g.key].map((_, i) => shpInput(g.key + '.' + i, 72)).join('<span style="color:#cbd5e1">|</span>')
      + '</div><div data-cuts="' + g.key + '" style="font-size:12px;color:#64748b;padding-top:4px"></div>';
    else if (g.kind === 'steps') { const rows = SHP.v[g.key], op = g.dir === 'le' ? '≤' : '≥';
      body = rows.map((r, i) => { const lastRow = i === rows.length - 1, nm = g.key === 'slope_pct' ? (d.slope_names || [])[i] : '';
        return '<div style="display:flex;align-items:center;gap:8px;padding:4px 0"><span class=shp-l style="flex:0 0 250px;display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:13px;color:#334155">'
          + (lastRow ? '<span style="color:#64748b">其余' + (g.dir === 'le' ? '（更大）' : '（更小）') + '</span>' : op + ' ' + shpInput(g.key + '.' + i + '.0', 76) + '<span style="font-size:12px;color:#94a3b8">' + esc(g.unit || '') + '</span>')
          + (nm ? '<span style="font-size:12px;color:#94a3b8">' + esc(nm) + '</span>' : '') + '</span><span style="color:#cbd5e1">→</span>' + shpInput(g.key + '.' + i + '.1', 64, 10) + '<span style="font-size:12px;color:#94a3b8">分</span></div>'; }).join(''); }
    return '<div style="margin-bottom:18px"><div style="font-size:13.5px;font-weight:700;color:#0f172a">' + esc(g.title) + '</div>'
      + (g.hint ? '<div style="font-size:12px;color:#94a3b8;line-height:1.6;margin:2px 0 4px">' + esc(g.hint) + '</div>' : '<div style="height:4px"></div>') + body + '</div>';
  };
  const tabs = d.schema.map((t, i) => '<span onclick="SHP.tab=' + i + ';shpRender()" style="cursor:pointer;padding:5px 12px;border-radius:8px;font-size:13px;font-weight:600;'
    + (SHP.tab === i ? 'background:#0f172a;color:#fff' : 'background:#f1f5f9;color:#475569') + '">' + esc(t.tab) + '</span>').join('');
  const state = d.custom ? '现在用的是改过的参数' + (d.saved_at ? '（' + esc(String(d.saved_at).replace('T', ' ').slice(0, 16)) + (d.saved_by ? ' ' + esc(d.saved_by) : '') + ' 保存）' : '') : '现在用的是默认参数';
  const btn = (t, fn, bg, fg) => '<span onclick="' + fn + '" style="cursor:pointer;padding:7px 16px;border-radius:8px;font-size:13px;font-weight:600;background:' + bg + ';color:' + fg + '">' + t + '</span>';
  b.innerHTML = '<div class="shd shd-head" style="display:flex;align-items:flex-start;gap:8px;margin-bottom:10px"><div style="flex:1"><b style="font-size:18px">' + SHP_KIND[SHP.kind].title + '</b>'
    + '<div style="font-size:12.5px;color:#64748b;margin-top:3px;line-height:1.6">' + state + '。和默认值不一样的格子标成黄色。' + SHP_KIND[SHP.kind].what + '</div></div>'
    + '<span onclick="document.getElementById(\'modal\').classList.remove(\'show\')" class=shd-x style="cursor:pointer;color:#94a3b8;font-size:20px;line-height:1;padding:2px 4px">✕</span></div>'
    + '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:14px">' + tabs + '</div>'
    + '<div>' + d.schema[SHP.tab].groups.map(group).join('') + '</div>'
    + '<div id=shpErr style="font-size:12.5px;color:#b91c1c;line-height:1.7;margin-bottom:8px"></div>'
    + '<div style="display:flex;gap:8px;align-items:center;justify-content:flex-end;position:sticky;bottom:-1px;background:#fff;padding:10px 0 2px;border-top:1px solid #f1f5f9">'
    + (d.can_edit ? '<span style="margin-right:auto">' + btn('全部填回默认值', 'shpDefaults()', '#f1f5f9', '#475569') + '</span>' + btn('取消', 'document.getElementById(\'modal\').classList.remove(\'show\')', '#f1f5f9', '#475569')
        + btn(SHP.busy ? '重算中…' : '保存并重算', 'shpSave()', SHP.busy ? '#a5b4fc' : '#4338ca', '#fff')
      : '<span style="font-size:12.5px;color:#94a3b8">只有管理员可以改</span>') + '</div>';
  shpSums();
}
function shpDefaults() { SHP.v = shpClone(SHP.dft); shpRender(); toast('已填回默认值，点「保存并重算」才生效'); }
async function shpSave() {
  if (SHP.busy) return;
  const empty = [...document.querySelectorAll('#modalBox input[data-p]')].some(e => e.value === '');
  const err = document.getElementById('shpErr');
  const bad = JSON.stringify(SHP.v).includes('""');
  if (empty || bad) { if (err) err.textContent = '有格子是空的，填上数再保存（别的页签里也看一下）'; return; }
  SHP.busy = true; shpRender();
  const after = SHP_KIND[SHP.kind].after, prev = after ? null : shRankSnap();
  let r = null; try { r = await api(SHP_KIND[SHP.kind].url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ params: SHP.v }) }); } catch (e) {}
  SHP.busy = false;
  if (!r || !r.ok) { shpRender(); const e2 = document.getElementById('shpErr'); if (e2) e2.innerHTML = ((r && r.errors) || ['保存没成功，稍后再试']).map(esc).join('<br>'); return; }
  document.getElementById('modal').classList.remove('show');
  if (after) { after(r); return; }
  SH.prev = prev; SH.view = 'rank';
  await loadSchoolhomes();
  const moved = SH.items.filter(it => it.score && !it.score.out && prev[it.id] && Math.abs((it.score.total || 0) - prev[it.id].total) >= 0.05).length;
  toast('已重算 ' + (r.scored || '') + ' 套，用时 ' + r.secs + ' 秒；' + moved + ' 套的综合分有变化');
}

// 评分卡:总分、每个维度每一项的取值、得分和依据;红旗扣分和提示单列
function shScoreHtml(it) {
  const s = it.score; if (!s || !s.dims) return '';
  const band = (SH_BANDS.find(b => b[0] === s.band) || [])[1] || '未分段';
  const head = '<div style="display:flex;align-items:baseline;gap:10px;margin-bottom:8px;flex-wrap:wrap"><b style="font-size:26px;color:#0f172a">' + s.total + '</b><span style="font-size:12.5px;color:#94a3b8">/ 100'
    + (s.base !== s.total ? ' · 扣分前 ' + s.base : '') + ' · 价位段 ' + esc(band) + '（参考价 ' + shMoney(s.ref_price) + '，' + esc(s.ref_src || '') + '）</span>'
    + (s.out ? '<span style="font-size:12px;padding:1px 8px;border-radius:6px;background:#fee2e2;color:#991b1b">不进排行榜：' + esc(s.out) + '</span>' : '') + '</div>';
  const dims = SH_DIMS.map(x => {
    const d = s.dims[x[0]]; if (!d) return '';
    const parts = Object.keys(d.parts || {}).map(k => { const p = d.parts[k];
      return '<tr><td style="width:118px;padding:3px 10px 3px 0;font-size:12.5px;color:#64748b;vertical-align:top">' + esc(p.name) + '</td>'
        + '<td style="width:250px;padding:3px 10px 3px 0;font-size:12.5px;color:' + (p.known ? '#0f172a' : '#94a3b8') + ';vertical-align:top;word-break:break-word">' + esc(String(p.value)) + '</td>'
        + '<td style="width:40px;padding:3px 10px 3px 0;font-size:12.5px;color:#475569;vertical-align:top">' + p.score + '</td>'
        + '<td style="padding:3px 0;font-size:11.5px;color:#94a3b8;line-height:1.5;vertical-align:top;word-break:break-word">' + esc(p.note || '') + '</td></tr>'; }).join('');
    return '<div style="margin-bottom:10px"><div style="font-size:13px;color:#0f172a;font-weight:600;margin-bottom:2px">' + shBar(d.score, 90) + x[1] + ' ' + d.score + ' <span style="font-weight:400;color:#94a3b8;font-size:12px">权重 ' + x[2] + '</span></div>'
      + '<table class=shsc style="border-collapse:collapse;margin-left:98px;table-layout:fixed;width:calc(100% - 98px)">' + parts + '</table></div>';
  }).join('');
  const pens = (s.penalties || []).length ? '<div style="font-size:12.5px;font-weight:700;color:#991b1b;margin-top:4px">红旗扣分</div>' + s.penalties.map(p => '<div style="font-size:13px;color:#991b1b;line-height:1.7">−' + p.pts + '　' + esc(p.note || '') + '</div>').join('') : '';
  const flags = (s.flags || []).length ? '<div style="font-size:12.5px;font-weight:700;color:#475569;margin-top:8px">提示（不扣分）</div>' + s.flags.map(f => '<div style="font-size:13px;color:#334155;line-height:1.7">· ' + esc(f) + '</div>').join('') : '';
  return head + dims + pens + flags + '<div style="font-size:11.5px;color:#94a3b8;margin-top:8px">评分是按公开数据和挂牌描述算的初筛，权重和分档是可调的起点，不是估值，也不能代替验房和看 LIM。</div>';
}
// 地块示意图:等高线(政府 1 米激光测绘高程)、地块边界(挂牌网站地图)、房屋轮廓(OpenStreetMap)、下坡方向。上北下南,坐标以地块中心为原点、单位米
// 「地块和地势」里的 3D(static/js/sh3d.js,按需加载):地形 + 地块 + 房屋。SH_3D = 当前这套的句柄,换一套或关弹窗时释放
// 房屋两种画法:体块(OSM 轮廓按层数拉高)和详细(读户型图得到的分层房间,it.model3d,点按钮让后端 /api/schoolhomes/model3d 生成)
let SH_3D = null, SH_3D_IT = null;
function shSketchHtml(it) {
  const t = it.terrain || {}, sk = ((it.drv || {}).shape || {}).sketch || (it.drv || {}).near || {}, sh = (it.drv || {}).shape || {};
  if (t.slope_pct == null) return '';
  const cap = ['坡度约 ' + t.slope_pct + '%' + (t.slope_pct > 4 && t.down ? '，向' + esc(t.down) + '下倾' : ''), (t.relief != null ? (sk.parcel ? '地块内' : '范围内') + '高差 ' + t.relief + ' 米（海拔 ' + t.lo + '–' + t.hi + ' 米）' : ''),
    (sh.frontage_m != null ? (sh.rear ? '后排地，临街 ' + sh.frontage_m + ' 米' : '临街 ' + sh.frontage_m + ' 米' + (sh.street_dir ? '（街道在' + esc(sh.street_dir) + '侧）' : '')) : ''),
    (sh.cover ? '房屋占地约 ' + Math.round(sh.cover * 100) + '%' : ''), (sh.yard_dir ? '院子主要在' + esc(sh.yard_dir) + '侧' : '')].filter(Boolean).join(' · ');
  const capHtml = '<div style="font-size:13px;color:#334155;line-height:1.8;margin-bottom:6px">' + cap + '</div>';
  if (!((t.grid || {}).z || []).length) return capHtml + '<div style="font-size:12px;color:#94a3b8">这套没有 1 米高程格网，画不了 3D。</div>';
  const b3 = (g, v, t2, on) => '<span data-g="' + g + '" data-v="' + v + '" onclick="sh3dCmd(this)" class="sh3b' + (on ? ' on' : '') + '">' + t2 + '</span>';
  return capHtml + '<style>.sh3b{display:inline-block;font-size:12px;line-height:1;padding:5px 8px;border:1px solid #cbd5e1;border-radius:6px;background:#fff;color:#334155;cursor:pointer;margin:0 4px 6px 0;user-select:none}.sh3b.on{background:#4338ca;border-color:#4338ca;color:#fff}.sh3b.go{background:#0f766e;border-color:#0f766e;color:#fff}.sh3g{color:#94a3b8;font-size:12px;margin:0 4px 0 6px}</style>'
    + '<div><span class="sh3g" style="margin-left:0">视角</span>' + b3('view', 'iso', '斜俯', 1) + b3('view', 'top', '俯视') + b3('view', 'street', '街道侧') + b3('view', 'down', '下坡侧') + b3('view', 'side', '侧面剖面')
    + '<span class="sh3g">太阳</span>' + b3('sun', 'am', '上午') + b3('sun', 'noon', '中午', 1) + b3('sun', 'pm', '下午')
    + '<span class="sh3g">土地</span>' + b3('glass', '1', '透明', 1) + b3('glass', '0', '实体') + b3('spin', '1', '自动旋转') + '</div>'
    + '<div id="sh3dBar2"></div>'
    + '<div id="sh3d" style="height:560px;border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;background:#eaf2fb;cursor:grab"><div style="padding:24px;font-size:13px;color:#94a3b8">3D 模型加载中…</div></div>'
    + (shMob() ? '<details class=shnote><summary>3D 模型怎么看、哪些是推断</summary>' : '') + '<div id="sh3dNote" style="font-size:11.5px;color:#94a3b8;line-height:1.6;margin-top:6px"></div>' + (shMob() ? '</details>' : '');
}
function sh3dHasFloor(it) {      // 存在本地的户型图:kind=floor,或者详情里点名是户型图的那几张(常混在普通照片里,下载时记成了照片)。和后端 sh_model3d.floor_files 同一口径
  const keys = {}; (it.floor_images || []).concat([].concat.apply([], (it.image_groups || []).filter(g => /floor/i.test(g.key || '')).map(g => g.images || []))).forEach(u => { const m = /([0-9a-f]{32,64})\.\w+(?:\?|$)/.exec(String(u)); if (m) keys[m[1]] = 1; });
  return (it.photo_files || []).some(f => f.file && (f.kind === 'floor' || keys[f.key]));
}
function sh3dBar2() {      // 第二排:房屋画法(体块 / 详细)、楼层、转向、生成按钮
  const bar = document.getElementById('sh3dBar2'), it = SH_3D_IT; if (!bar || !it) return;
  const b3 = (g, v, t2, on, cls) => '<span data-g="' + g + '" data-v="' + v + '" onclick="sh3dCmd(this)" class="sh3b' + (on ? ' on' : '') + (cls ? ' ' + cls : '') + '">' + t2 + '</span>';
  const m = it.model3d, f = SH_3D ? SH_3D.info() : {};
  let h = '';
  if (m && (m.levels || []).length) {
    h = '<span class="sh3g" style="margin-left:0">房屋</span>' + b3('detail', '1', '详细（户型图）', f.detail) + b3('detail', '0', '体块', !f.detail);
    if (f.detail) h += '<span class="sh3g">屋顶</span>' + b3('roof', '1', '盖上', f.roof && !f.cut) + b3('roof', '0', '掀开', !f.roof && !f.cut) + b3('roof', 'cut', '剖切墙', f.cut)
      + '<span class="sh3g">楼层</span>' + b3('level', 'all', '整栋', 1) + m.levels.map((l, i) => b3('level', i, esc(l.name || ('第 ' + (i + 1) + ' 层')))).join('')
      + '<span class="sh3g">朝向不对？</span>' + b3('rot', '90', '转 90°');
    if (!SH_PUB) h += b3('gen', '1', '重新读户型图') + b3('look', '1', m.look ? '重新看实景照片' : '按实景照片细化外形', 0, m.look ? '' : 'go');
  } else if (!SH_PUB && sh3dHasFloor(it)) h = b3('gen', '1', '生成详细 3D（读户型图）', 0, 'go') + '<span style="font-size:12px;color:#94a3b8">让视觉模型读这套的户型图，按房间分层建模，约半分钟到一分钟</span>';
  bar.innerHTML = h;
}
function sh3dLookNote(k) {      // 实景照片读出来的外形,以及哪些还是示意
  if (!k) return '<b>门窗的位置、屋顶的真实造型、层高户型图上都没有，是按常见做法画的（每层 2.7 米、24° 四面坡）；点「按实景照片细化外形」可以让视觉模型看外观和航拍照片来定屋顶和外立面。</b>';
  const r = k.roof || {}, w = k.wall || {}, sw = c => c ? '<span style="display:inline-block;width:10px;height:10px;border-radius:2px;border:1px solid #cbd5e1;vertical-align:-1px;margin:0 3px;background:' + esc(c) + '"></span>' : '';
  const RF = { hip: '四面坡', gable: '两面坡', flat: '平屋顶', skillion: '单面坡', mixed: '几种混着（按四面坡画）' }, PT = { flat: '基本平', low: '平缓', medium: '一般', steep: '陡' }, EV = { none: '基本没有出檐', small: '出檐一般', wide: '出檐很宽' }, GZ = { small: '窗少而小', normal: '窗一般大', large: '大面积落地玻璃' }, RL = { glass: '玻璃栏杆', metal: '金属栏杆', timber: '木栏杆', solid: '实心矮墙', none: '没有阳台栏杆' };
  const bits = [];
  bits.push('屋顶' + (r.form ? RF[r.form] : '形式看不出（按四面坡画）') + (r.pitch ? '、坡度' + PT[r.pitch] + (r.pitch_deg ? '（按 ' + r.pitch_deg + '° 画）' : '') : '') + (r.color ? sw(r.color) : '') + (r.material ? esc(r.material) : '') + (r.eave ? '、' + EV[r.eave] : ''));
  if (w.color || w.material) bits.push('外墙' + sw(w.color) + esc(w.material || '') + (w.upper ? '，上层' + sw(w.upper) : ''));
  if (k.glazing) bits.push(GZ[k.glazing]);
  if ((k.garage || {}).doors) bits.push('车库门 ' + k.garage.doors + ' 扇');
  if (k.rail) bits.push(RL[k.rail]);
  if (k.storeys) bits.push('从外面看是 ' + k.storeys + ' 层' + (k.storeys_note ? '（' + esc(k.storeys_note) + '）' : ''));
  return '外形是视觉模型看 ' + k.photos + ' 张外观和航拍照片（其中 ' + k.useful + ' 张看得到房子）定的：' + bits.join('；') + '。'
    + ((k.features || []).length ? '照片里还看到：' + k.features.map(esc).join('；') + '。' : '')
    + '<b>照片定得了屋顶和外立面长什么样，定不了每扇窗、每扇门具体在哪面墙上：窗是在每间房朝外的墙上各画一樘，车库门画在朝街的那面墙上，都是示意；层高仍按每层 2.7 米。</b>'
    + (k.notes ? '<span style="color:#64748b">模型拿不准的地方：' + esc(k.notes) + '</span> ' : '')
    + ((k.warns || []).length ? '<span style="color:#b45309">' + k.warns.map(esc).join('；') + '。</span>' : '');
}
function sh3dNote() {
  const note = document.getElementById('sh3dNote'); if (!note || !SH_3D) return;
  const f = SH_3D.info(), m = (SH_3D_IT || {}).model3d, b = f.bury;
  let bury = '';
  if (b) bury = b.diff < 0.5 ? '房屋脚下的地面基本是平的（高差 ' + b.diff + ' 米）。'
    : '房屋脚下原来的地面高差 ' + b.diff + ' 米：按房子坐在一块挖平的台地上画' + (b.depth >= 0.3 ? '，坡上一侧挖下去约 ' + b.depth + ' 米（房子旁边那道土坎）' : '') + (b.stilt >= 0.3 ? '，坡下一侧垫高约 ' + b.stilt + ' 米（灰色是基础）' : '') + '。';
  note.innerHTML = (shMob() ? '单指拖动旋转，双指捏合缩放、双指拖动平移。' : '拖动旋转，滚轮缩放，右键拖动平移。') + '地面是政府 2024 年激光测绘的高程（' + f.cell + ' 米一格），' + (f.big ? '地块比房子大很多，只画了房子周围 9 米' : '只画了地块周围 5 米') + '；整栋都在这个范围里的邻居房子画成半透明的灰块；' + (f.parcel ? '红色围栏是地块边界，绿色是地块里面。' : '还没采到地块边界。')
    + (f.detail && m ? '房屋是按户型图建的：每间房（含走道、楼梯）的位置和大小由视觉模型从图上读出，每层按 2.7 米' + (f.height ? '，<b>屋脊离房屋周围最低处的地面约 ' + f.height + ' 米</b>' : '') + '。'
        + '摆放是自动挑的：在 4 个朝向里选和地图上的房屋轮廓（掀开屋顶后的蓝线）重合最多的' + (f.overlap != null ? '（重合度 ' + f.overlap + '%' + (f.scale && f.scale !== 1 ? '，户型图放大了 ' + Math.round((f.scale - 1) * 100) + '% 补上墙厚' : '') + '）' : '') + '，朝向不对就点「转 90°」。'
        + ((f.snap || []).length ? '上层和下层在图上是分开画的，按外墙上下对齐挪过：' + f.snap.map(x => esc(x[0]) + ' 挪了 ' + Math.round(Math.hypot(x[1], x[2]) * 10) / 10 + ' 米').join('、') + '。' : '')
        + sh3dLookNote(m.look)
        + ((m.look_err && !m.look) ? '<span style="color:#b45309">实景照片没看成：' + esc(m.look_err) + '。</span>' : '')
        + ((m.warns || []).length ? '<span style="color:#b45309">' + m.warns.map(esc).join('；') + '。</span>' : '')
      : f.own ? '房屋只有平面轮廓（OpenStreetMap），高度是按层数推的体块：本房按 ' + f.storeys[0] + ' 层画（' + esc(f.storeys[1]) + '），邻居一律按一层画，屋顶只是示意。'
      : '地图上还没有这套房的轮廓（新建房常见），所以只画了地和邻居的房子。')
    + bury + '<b>房子落在哪个高度是按现在的地面推的，不是图纸上的数据</b>：底层地面取房屋脚下地面偏高的位置，高出来的土挖平。太阳按春秋分前后的大致位置打光（南半球太阳在北边）。';
}
async function sh3dInit(it) {
  const el = document.getElementById('sh3d'); if (!el) return;
  if (SH_3D) { try { SH_3D.dispose(); } catch (e) {} SH_3D = null; }
  SH_3D_IT = it;
  let h = null;
  try { const m = await import(SH_PUB ? new URL('js/sh3d.js', location.href).href : '/static/js/sh3d.js'); if (document.getElementById('sh3d') !== el) return; h = m.mount(el, it); } catch (e) { h = null; console.error(e); }
  if (!h) { el.style.height = 'auto'; el.innerHTML = '<div style="padding:24px;font-size:13px;color:#94a3b8">3D 模型没画出来（浏览器不支持 WebGL，或这套的高程格网盖不到地块）。</div>'; return; }
  SH_3D = h;
  const f = h.info();
  document.querySelectorAll('.sh3b[data-g="view"]').forEach(b => { if ((b.dataset.v === 'street' && !f.street) || ((b.dataset.v === 'down' || b.dataset.v === 'side') && !f.down)) b.style.display = 'none'; });
  sh3dBar2(); sh3dNote();
}
async function sh3dCmd(b) {
  const g = b.dataset.g, v = b.dataset.v, it = SH_3D_IT;
  if (g === 'spin') { b.classList.toggle('on'); if (SH_3D) SH_3D.setSpin(b.classList.contains('on')); return; }
  if (g === 'gen') {
    if (!it || b.dataset.busy) return;
    b.dataset.busy = '1'; b.textContent = '正在读户型图…（约半分钟到一分钟，别关弹窗）';
    let r = null; try { r = await api('/api/schoolhomes/model3d', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: it.id }) }); } catch (e) {}
    if (SH_3D_IT !== it) return;
    if (!r || !r.ok) { toast('详细 3D 没生成：' + ((r && r.reason) || '后端没回应')); sh3dBar2(); return; }
    it.model3d = r.model3d; if (SH_3D) SH_3D.setDetail(true, it.model3d);
    sh3dBar2(); sh3dNote(); return;
  }
  if (g === 'look') {
    if (!it || b.dataset.busy) return;
    b.dataset.busy = '1'; b.textContent = '正在看实景照片…（约半分钟，别关弹窗）';
    let r = null; try { r = await api('/api/schoolhomes/model3d', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: it.id, look: 1 }) }); } catch (e) {}
    if (SH_3D_IT !== it) return;
    if (!r || !r.ok) { toast('没看成：' + ((r && r.reason) || '后端没回应')); sh3dBar2(); return; }
    const rot = (it.model3d || {}).rot; it.model3d = r.model3d; if (rot != null) it.model3d.rot = rot;
    if (SH_3D) SH_3D.setDetail(true, it.model3d);
    sh3dBar2(); sh3dNote(); return;
  }
  if (!SH_3D) return;
  if (g === 'rot') {
    const rot = ((SH_3D.info().rot || 0) + 90) % 360; SH_3D.setRot(rot); if (it && it.model3d) it.model3d.rot = rot; sh3dNote();
    try { api('/api/schoolhomes/model3d', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: it.id, rot: rot }) }); } catch (e) {}
    return;
  }
  if (g === 'detail') { SH_3D.setDetail(v === '1'); sh3dBar2(); sh3dNote(); return; }
  if (g === 'roof') { if (v === 'cut') { SH_3D.setRoof(false); SH_3D.setCut(true); } else { SH_3D.setCut(false); SH_3D.setRoof(v === '1'); } sh3dBar2(); sh3dNote(); return; }
  document.querySelectorAll('.sh3b[data-g="' + g + '"]').forEach(x => x.classList.toggle('on', x === b));
  if (g === 'view') SH_3D.setView(v); else if (g === 'sun') SH_3D.setSun(v); else if (g === 'glass') { SH_3D.setGlass(v === '1'); } else if (g === 'level') SH_3D.setLevel(v);
}
function shAiHtml(it) {
  const a = it.ai; if (!a) return '';
  const row = (k, v, ev) => (v === null || v === undefined || v === '' || v === '未说明') ? '' : '<tr><td style="width:110px;padding:4px 12px 4px 0;font-size:12.5px;color:#94a3b8;white-space:nowrap;vertical-align:top">' + k + '</td><td style="padding:4px 0;font-size:13px;color:#0f172a;vertical-align:top">' + esc(String(v))
    + (ev ? '<div style="font-size:11.5px;color:#94a3b8;margin-top:1px;line-height:1.5">“' + esc(ev) + '”</div>' : '') + '</td></tr>';
  const list = (k, arr) => (arr || []).length ? row(k, arr.join('；')) : '';
  return '<div style="font-size:13.5px;color:#0f172a;margin-bottom:6px">' + esc(a.summary_zh || '') + '</div><table style="border-collapse:collapse">'
    + row('朝向', a.orientation === '未说明' ? '' : '朝' + a.orientation, a.orientation_evidence) + row('采光', a.sun, a.sun_evidence) + row('新旧和翻新', a.renovation, a.renovation_evidence)
    + row('楼层', a.levels) + row('户型', a.layout_zh) + row('室外', a.outdoor_zh) + row('车库停车', a.garage_zh) + row('保温舒适', a.comfort_zh)
    + row('附属单元', a.extra_dwelling === true ? '有' : '', a.extra_dwelling_evidence) + row('原文说的潜力', a.potential_zh) + row('关于学校', a.school_claim)
    + row('卖方', a.seller_type, a.seller_evidence) + list('原文明说的问题', a.issues) + list('读下来的疑点', a.red_flags) + '</table>';
}

// ===== 详情里的可交互地图(Leaflet,库在 /static/vendor/leaflet,第一次打开详情时才加载)=====
// 底图:街道(OpenStreetMap)/ 卫星(Esri World Imagery),都不用密钥。叠加层:
//   本房地块边界 + 每边长度(库里的 boundary,采自挂牌网站地图)· 周围地块 + 门牌(奥克兰市议会公开的 AC_Property)
//   等高线(奥克兰市议会 Contours2024 地图服务,全区连续)· 洪泛区 / 易涝洼地 / 地表径流路径(奥克兰市议会公开图层)
// 市议会图层由浏览器直接按当前视野去取(ArcGIS 接口,允许跨域),不经过本机服务;放大到一定级别才取,免得一次拉太多。
const SH_ARC = 'https://services1.arcgis.com/n4yPwebTjJCmXB6W/arcgis/rest/services/';
const SH_CONTOUR = 'https://mapspublic.aklc.govt.nz/arcgis/rest/services/Contours2024/MapServer';
let SH_MAP = null, SH_LF = null;
function shLeaflet() {
  if (window.L) return Promise.resolve();
  if (SH_LF) return SH_LF;
  SH_LF = new Promise((ok, bad) => {
    const c = document.createElement('link'); c.rel = 'stylesheet'; c.href = (SH_PUB ? '' : '/static/') + 'vendor/leaflet/leaflet.min.css'; document.head.appendChild(c);
    const j = document.createElement('script'); j.src = (SH_PUB ? '' : '/static/') + 'vendor/leaflet/leaflet.min.js'; j.onload = () => ok(); j.onerror = () => { SH_LF = null; bad(new Error('地图库加载失败')); }; document.head.appendChild(j);
  });
  return SH_LF;
}
function shMapHtml(it) {
  const has = ((it.boundary || {}).polys || []).length > 0;
  if (!has && !(it.lat && it.lng)) return '';
  return '<div id="shMap" style="height:460px;border:1px solid #e2e8f0;border-radius:8px;background:#f1f5f9;z-index:0"></div>'
    + '<div id="shMapNote" style="font-size:12.5px;color:#334155;line-height:1.7;margin-top:6px"></div><div id="shMapWarn" style="font-size:12.5px;color:#b45309;line-height:1.7"></div>'
    + (shMob() ? '<details class=shnote><summary>地图怎么看</summary>' : '') + '<div style="font-size:11.5px;color:#94a3b8;line-height:1.6;margin:2px 0 14px">右上角切换街道 / 卫星底图和叠加层。' + (has ? '红框是这套房的地块边界和每条边的长度（采自挂牌网站地图）；' : '这套还没采到地块边界，红点是房源坐标；')
    + '灰线是周围地块、数字是门牌（点地块看地址和法律描述）。绿色标签是库里的成交（价格 · 年月，点开看详情）：绿 = 在下面「周边成交」选的时间内，灰 = 更早（拉远后收成圆点），黄 = 空地、打包或建成前的成交；虚线圈是选的半径。等高线是奥克兰市议会 2024 年的全区数据，数字是海拔，放得越大间隔越细（1 米 → 0.5 米）。洪水相关三层来自奥克兰市议会的公开数据，是模型推算的范围，买房前仍以 LIM 报告为准。卫星图的拍摄时间不一定是最近的。</div>' + (shMob() ? '</details>' : '');
}
// 按当前视野向市议会的 ArcGIS 图层取要素、画成 GeoJSON;挪动地图后重取(上一次没回来的作废)
function shArcLayer(map, svc, name, minZoom, fields, style, each) {
  const grp = L.layerGroup(); let seq = 0, timer = null, ctl = null;
  const load = () => {
    if (!map.hasLayer(grp)) return;
    if (map.getZoom() < minZoom) { grp.clearLayers(); shMapCut(map, name, false); return; }
    const b = map.getBounds().pad(0.15), my = ++seq;
    if (ctl) ctl.abort(); ctl = new AbortController();
    const u = SH_ARC + svc + '/FeatureServer/0/query?where=1%3D1&geometry=' + [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()].map(v => v.toFixed(6)).join(',')
      + '&geometryType=esriGeometryEnvelope&inSR=4326&spatialRel=esriSpatialRelIntersects&outFields=' + encodeURIComponent(fields) + '&outSR=4326&f=geojson';
    fetch(u, { signal: ctl.signal }).then(r => r.json()).then(gj => {
      if (my !== seq || !SH_MAP || SH_MAP.map !== map) return;
      grp.clearLayers(); grp._seen = {};
      shMapCut(map, name, !!(gj && (gj.exceededTransferLimit || (gj.properties || {}).exceededTransferLimit)));
      if (gj && gj.features) L.geoJSON(gj, { style: style, onEachFeature: each ? (f, ly) => each(f, ly, grp) : undefined }).addTo(grp);
    }).catch(() => {});
  };
  const kick = () => { clearTimeout(timer); timer = setTimeout(load, 350); };
  map.on('moveend', kick); grp.on('add', kick); grp.on('remove', () => shMapCut(map, name, false));
  return grp;
}
function shMapCut(map, name, cut) {   // 哪几层在当前视野里没取全(市议会接口一次最多给 2000 个)→ 在地图下面写明
  if (!SH_MAP || SH_MAP.map !== map) return;
  SH_MAP.cut = SH_MAP.cut || {}; SH_MAP.cut[name] = cut;
  const w = document.getElementById('shMapWarn'), ns = Object.keys(SH_MAP.cut).filter(k => SH_MAP.cut[k]);
  if (w) w.innerHTML = ns.length ? '当前视野里「' + ns.map(esc).join('、') + '」太多，市议会接口一次只给 2000 个，图上只画出了一部分；放大后就完整了。' : '';
}
async function shMapInit(it) {
  const el = document.getElementById('shMap'); if (!el) return;
  try { await shLeaflet(); } catch (e) { el.innerHTML = '<div style="padding:24px;color:#94a3b8;font-size:13px">地图库加载失败，刷新页面再试</div>'; return; }
  if (!document.getElementById('shMap') || document.getElementById('shMap') !== el) return;   // 加载期间弹窗已换成别的房
  if (SH_MAP) { try { SH_MAP.map.remove(); } catch (e) {} SH_MAP = null; }
  const polys = ((it.boundary || {}).polys || []).filter(p => (p || []).length > 2), edges = (it.boundary || {}).edges || [];
  el.classList.add('sh-street');
  const map = L.map(el, { zoomControl: true, maxZoom: 21, zoomSnap: 0.5, attributionControl: true });
  SH_MAP = { map: map, id: it.id };
  map.attributionControl.setPrefix(false);
  const street = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 21, maxNativeZoom: 19, attribution: '© OpenStreetMap' }).addTo(map);
  const sat = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 21, maxNativeZoom: 20, attribution: '卫星图 © Esri, Maxar, Earthstar Geographics' });
  // 本房:边界 + 边长
  const own = L.layerGroup().addTo(map);
  if (polys.length) {
    polys.forEach(p => L.polygon(p.map(q => [q[1], q[0]]), { color: '#dc2626', weight: 2.5, fillColor: '#dc2626', fillOpacity: 0.06, interactive: false }).addTo(own));
    edges.forEach(e => { if (!e || !e.mid || !(e.m >= 1)) return;
      L.marker([e.mid[1], e.mid[0]], { interactive: false, icon: L.divIcon({ className: '', iconSize: [0, 0], html: '<span style="position:absolute;transform:translate(-50%,-50%);white-space:nowrap;font-size:11.5px;font-weight:600;color:#7f1d1d;background:rgba(255,255,255,.82);padding:0 3px;border-radius:3px" class="sh-near">' + (Math.round(e.m * 10) / 10) + 'm</span>' }) }).addTo(own); });
    map.fitBounds(L.latLngBounds([].concat.apply([], polys).map(q => [q[1], q[0]])).pad(0.9), { maxZoom: 20 });
  } else {
    L.circleMarker([it.lat, it.lng], { radius: 7, color: '#fff', weight: 2, fillColor: '#dc2626', fillOpacity: 1, interactive: false }).addTo(own);
    map.setView([it.lat, it.lng], 19);
  }
  // 周围地块 + 门牌
  const lots = shArcLayer(map, 'AC_Property_Query', '周围地块', 17, 'STREETNUMBER,FORMATTEDADDRESS,PROPERTYDESCRIPTION,FORMATTEDTITLES,SITEOBJECTTYPE', () => ({ color: '#475569', weight: 1, fillColor: '#475569', fillOpacity: 0, className: 'sh-lot' }), (f, ly, grp) => {
    const p = f.properties || {};
    ly.bindPopup('<div style="font-size:13px;line-height:1.6"><b>' + esc(p.FORMATTEDADDRESS || '') + '</b>' + (p.PROPERTYDESCRIPTION ? '<br><span style="color:#64748b">法律描述：</span>' + esc(p.PROPERTYDESCRIPTION) : '') + (p.FORMATTEDTITLES ? '<br><span style="color:#64748b">产权号：</span>' + esc(p.FORMATTEDTITLES) : '') + '</div>');
    if (!p.STREETNUMBER || map.getZoom() < 18) return;
    let c; try { c = ly.getBounds().getCenter(); } catch (e) { return; }
    const key = c.lat.toFixed(5) + ',' + c.lng.toFixed(5) + ':' + p.STREETNUMBER; if ((grp._seen = grp._seen || {})[key]) return; grp._seen[key] = 1;   // 同一块地上的几户(同图形同门牌)只标一次
    L.marker(c, { interactive: false, icon: L.divIcon({ className: '', iconSize: [0, 0], html: '<span class="sh-num" style="position:absolute;transform:translate(-50%,-50%);white-space:nowrap;font-size:11.5px;font-weight:600;color:#0f172a;text-shadow:0 0 3px #fff,0 0 3px #fff,0 0 3px #fff">' + esc(String(p.STREETNUMBER)) + '</span>' }) }).addTo(grp);
  }).addTo(map);
  // 等高线:奥克兰市议会 2024 年的全区等高线地图服务(连续覆盖,不是一套一套画的)。服务按比例尺自动换间隔:拉远 5 米,平常 1 米,放到最大 0.5 / 0.25 米,数字是海拔。
  // 它是按需出图的接口(不是现成瓦片),这里按 512 像素一块去要(出 1024 像素保证清晰;dpi 报 288 = 线和数字放大到 1.5 倍,不然数字只有 8 像素看不清,代价是换间隔的级别晚半级);线本身很细很浅,用滤镜重新上色(见下)
  // 重新上色用的滤镜:服务出的图是浅橙色细线 + 数字带白色衬底,直接压暗 / 提亮会把衬底变成一团色块。
  // 这里把每个像素换成固定颜色(街道图上深棕、卫星图上亮黄),不透明度 = 原不透明度 − 蓝色分量 → 白衬底变透明,橙色的线和数字留下
  if (!document.getElementById('shCtrDark')) {
    const h = document.createElement('div'); h.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden';
    h.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" width="0" height="0"><filter id="shCtrDark" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="0 0 0 0 .42  0 0 0 0 .16  0 0 0 0 .02  0 0 -1.4 1.3 0"/></filter>'
      + '<filter id="shCtrLight" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="0 0 0 0 1  0 0 0 0 .92  0 0 0 0 .3  0 0 -1.4 1.3 0"/></filter></svg>';
    document.body.appendChild(h);
  }
  map.createPane('shContour'); map.getPane('shContour').style.zIndex = 350; map.getPane('shContour').classList.add('sh-contour');
  const cont = L.tileLayer('', { pane: 'shContour', tileSize: 512, zoomOffset: -1, minZoom: 14, maxZoom: 21, attribution: '等高线 © Auckland Council' });
  cont.getTileUrl = function (c) {
    const W = 20037508.342789244, n = Math.pow(2, c.z - 1), sz = 2 * W / n,   // 512 像素一块 = 低一级的标准瓦片格网(c.z 是地图级别,没减过 zoomOffset)
       x0 = -W + c.x * sz, y1 = W - c.y * sz;
    return SH_CONTOUR + '/export?bbox=' + [x0, y1 - sz, x0 + sz, y1].map(v => v.toFixed(2)).join(',') + '&bboxSR=3857&imageSR=3857&size=1024,1024&dpi=288&format=png32&transparent=true&f=image';
  };
  // 洪水相关三层
  const fp = shArcLayer(map, 'Flood_Plains', '洪泛区', 14, 'OBJECTID', () => ({ color: '#1d4ed8', weight: 1, fillColor: '#2563eb', fillOpacity: 0.3, interactive: false }));
  const fpa = shArcLayer(map, 'Flood_Prone_Areas', '易涝洼地', 14, 'OBJECTID', () => ({ color: '#7c3aed', weight: 1, dashArray: '4 3', fillColor: '#8b5cf6', fillOpacity: 0.22, interactive: false }));
  const ofp = shArcLayer(map, 'Overland_Flow_Paths', '地表径流路径', 16, 'OBJECTID', () => ({ color: '#0891b2', weight: 1.6, dashArray: '6 4', opacity: 0.95, interactive: false }));
  // 成交底库:每笔成交标价格和年月;虚线圈 = 可比成交的半径
  const sold = L.layerGroup().addTo(map); SH_MAP.sold = sold; SH_MAP.it = it; shSalesDraw();
  const sw = (c, dash) => '<span style="display:inline-block;width:14px;height:0;border-top:' + (dash ? '2px dashed ' : '3px solid ') + c + ';vertical-align:middle;margin-right:4px"></span>';
  const ov = {};
  ov[sw('#dc2626') + '本房地块和边长'] = own; ov[sw('#475569') + '周围地块和门牌'] = lots;
  ov[sw('#15803d') + '近期成交'] = sold;
  ov[sw('#b45309') + '等高线'] = cont;
  ov[sw('#2563eb') + '洪泛区'] = fp; ov[sw('#8b5cf6', 1) + '易涝洼地'] = fpa; ov[sw('#0891b2', 1) + '地表径流路径'] = ofp;
  L.control.layers({ '街道': street, '卫星': sat }, ov, { collapsed: shMob() }).addTo(map);
  // 记住上次选的底图和叠加层,下一套房沿用
  const names = Object.keys(ov), plain = k => k.replace(/<[^>]*>/g, ''), LS = 'sh_map_layers';
  let pref = null; try { pref = JSON.parse(localStorage.getItem(LS) || 'null'); } catch (e) {}
  const known = (pref && pref.known) || names.map(plain).filter(n => n !== '近期成交');   // 存偏好之后才加的图层按默认开着
  if (pref && pref.on) names.forEach(k => { if (known.indexOf(plain(k)) < 0) return; const want = pref.on.indexOf(plain(k)) >= 0; if (want && !map.hasLayer(ov[k])) map.addLayer(ov[k]); if (!want && map.hasLayer(ov[k])) map.removeLayer(ov[k]); });
  if (pref && pref.sat) { map.removeLayer(street); map.addLayer(sat); el.classList.remove('sh-street'); }
  const keep = () => { try { localStorage.setItem(LS, JSON.stringify({ sat: map.hasLayer(sat), known: names.map(plain), on: names.filter(k => map.hasLayer(ov[k])).map(plain) })); } catch (e) {} };
  map.on('overlayadd overlayremove baselayerchange', keep);
  // 街道底图自己带门牌,再叠一遍会重影 → 我们的门牌只在卫星图上显示;卫星图上地块线换成浅黄(深灰看不见)
  if (!document.getElementById('shMapCss')) { const st = document.createElement('style'); st.id = 'shMapCss'; st.textContent = '.sh-far .sh-near{display:none}.sh-sale-d{display:none}.sh-wide .sh-sale-t,.sh-mid .sh-old .sh-sale-t{display:none}.sh-wide .sh-sale-d,.sh-mid .sh-old .sh-sale-d{display:inline-block}.sh-street .sh-num{display:none}#shMap:not(.sh-street) path.sh-lot{stroke:#fef08a;stroke-width:1.3;stroke-opacity:.9}.sh-street .sh-contour{filter:url(#shCtrDark)}#shMap:not(.sh-street) .sh-contour{filter:url(#shCtrLight) drop-shadow(0 0 1px rgba(0,0,0,.95))}'; document.head.appendChild(st); }
  map.on('baselayerchange', e => el.classList.toggle('sh-street', e.layer === street));
  const far = () => { el.classList.toggle('sh-far', map.getZoom() < 18.5); el.classList.toggle('sh-wide', map.getZoom() < 15.5); el.classList.toggle('sh-mid', map.getZoom() < 17.5); }; map.on('zoomend', far); far();   // 拉远后边长和等高线数字会挤成一团,收起来
  L.control.scale({ imperial: false, maxWidth: 120 }).addTo(map);
  setTimeout(() => { try { map.invalidateSize(); } catch (e) {} }, 60);
  shMapFlood(it, polys[0]);
}
// 这块地和洪水相关三层有没有交叠(只数个数,不取图形):写在地图下面,不用打开图层也能看到
async function shMapFlood(it, poly) {
  const note = document.getElementById('shMapNote'); if (!note || !poly) return;
  const geom = encodeURIComponent(JSON.stringify({ rings: [poly.concat([poly[0]])], spatialReference: { wkid: 4326 } }));
  const one = svc => fetch(SH_ARC + svc + '/FeatureServer/0/query?where=1%3D1&geometry=' + geom + '&geometryType=esriGeometryPolygon&inSR=4326&spatialRel=esriSpatialRelIntersects&returnCountOnly=true&f=json').then(r => r.json()).then(j => (j && typeof j.count === 'number') ? j.count : null).catch(() => null);
  const [a, b, c] = await Promise.all([one('Flood_Plains'), one('Flood_Prone_Areas'), one('Overland_Flow_Paths')]);
  if (!SH_MAP || SH_MAP.id !== it.id || !document.getElementById('shMapNote')) return;
  const says = (n, yes, no) => n == null ? '<span style="color:#94a3b8">' + no + '没查到（接口没回应）</span>' : n > 0 ? '<b style="color:#b91c1c">' + yes + '</b>' : '<span style="color:#166534">' + no + '</span>';
  document.getElementById('shMapNote').innerHTML = '市议会洪水图层和这块地：' + [says(a, '有洪泛区压到地块', '不在洪泛区'), says(b, '有易涝洼地压到地块', '不在易涝洼地'), says(c, '有 ' + c + ' 条地表径流路径经过', '没有地表径流路径经过')].join(' · ');
}
// ---------- 成交底库:地图上的「近期成交」图层 + 详情里的可比成交 ----------
// 数据来自 /api/schoolhomes/sales(全部成交,进页面后取一次)和 /api/schoolhomes/comps(这套房周围的)。半径和月数存在 localStorage 的 sh_comps,图层和表共用。
let SH_SALES = null, SH_SALES_K = '';
function shCompSet() {
  try { const p = JSON.parse(localStorage.getItem('sh_comps') || 'null'); if (p) return { radius: +p.radius || 500, months: p.months == null ? 6 : +p.months }; } catch (e) {}
  return { radius: 500, months: 6 };
}
function shM(v) { return v ? '$' + (v / 1e6).toFixed(v >= 1e7 ? 1 : 2) + 'M' : ''; }
function shMonthsAgo(n) { const d = new Date(); d.setDate(d.getDate() - Math.round(n * 30.44)); return d.toISOString().slice(0, 10); }
function shSaleNotes(f) { f = f || {}; return [f.pre_build ? '成交在现房建成之前（卖的是旧房或空地）' : '', f.parent_record ? '整块地的成交记录' : '', f.bundle ? '多套打包' : '', f.multi ? '一个地址多套' : '', f.is_lot ? '空地 / 期房地块' : ''].filter(Boolean); }
async function shSalesDraw() {
  const M = SH_MAP; if (!M || !M.sold) return;
  const sk = SH_PUB ? M.it.id : 'all';      // 公开页的成交点是按房源分开存的(这套房周围 1.6 公里)
  if (!SH_SALES || SH_SALES_K !== sk) { try { const r = await api('/api/schoolhomes/sales?months=0' + (SH_PUB ? '&id=' + encodeURIComponent(sk) : '')); if (!r || !r.items) return; SH_SALES = r.items; SH_SALES_K = sk; } catch (e) { return; } }
  if (SH_MAP !== M) return;
  const cs = shCompSet(), cut = cs.months > 0 ? shMonthsAgo(cs.months) : '', it = M.it;
  M.sold.clearLayers();
  if (it.lat && it.lng) M.ring = L.circle([it.lat, it.lng], { radius: cs.radius, color: '#15803d', weight: 2.5, dashArray: '8 6', fill: false, interactive: false }).addTo(M.sold);
  SH_SALES.forEach(x => {
    if (x.uid === it.id || !x.lat || !x.lng) return;
    const inWin = !cut || x.date >= cut, odd = shSaleNotes(x.flags).length > 0, col = !inWin ? '#64748b' : odd ? '#a16207' : '#15803d';
    const txt = (x.price ? shM(x.price) : '未公开') + ' · ' + x.date.slice(0, 7);
    const html = '<span class="' + (inWin ? '' : 'sh-old') + '" style="position:absolute;transform:translate(-50%,-50%);display:flex;align-items:center;white-space:nowrap;cursor:pointer">'
      + '<i class="sh-sale-d" style="width:9px;height:9px;border-radius:50%;background:' + col + ';border:1.5px solid #fff;box-shadow:0 0 2px rgba(0,0,0,.5)"></i>'
      + '<b class="sh-sale-t" style="font-size:11.5px;font-weight:700;color:#fff;background:' + col + ';padding:1px 5px;border-radius:9px;box-shadow:0 0 0 1.5px #fff,0 1px 3px rgba(0,0,0,.35);opacity:' + (inWin ? 1 : .8) + '">' + esc(txt) + '</b></span>';
    const ratio = x.price && x.rv ? (x.price / x.rv).toFixed(2) : '';
    L.marker([x.lat, x.lng], { icon: L.divIcon({ className: '', iconSize: [0, 0], html: html }), zIndexOffset: inWin ? 500 : 0 }).bindPopup(
      '<div style="font-size:13px;line-height:1.7"><b>' + esc(x.address || '') + '</b><br>' + esc(x.date) + ' 成交 · <b>' + (x.price ? shMoney(x.price) : '价格未公开') + '</b>'
      + '<br>' + [(x.beds != null ? x.beds + ' 卧' : ''), (x.baths ? x.baths + ' 浴' : ''), (x.floor_area ? '建面 ' + Math.round(x.floor_area) + '㎡' : ''), (x.land_area ? '地面 ' + Math.round(x.land_area) + '㎡' : ''), esc(x.title_type || '')].filter(Boolean).join(' · ')
      + (x.rv ? '<br>政府估值 ' + shMoney(x.rv) + (ratio ? '，成交价是它的 ' + ratio + ' 倍' : '') : '')
      + shSaleNotes(x.flags).map(n => '<br><span style="color:#a16207">' + n + '</span>').join('')
      + (SH_PUB ? (SH.items.some(y => y.id === x.uid) ? '<br><a href="javascript:void(0)" onclick="shDetail(\'' + esc(x.uid) + '\')" style="color:#4338ca">打开这套</a>' : '')
        : '<br><span style="color:#94a3b8">来源：' + esc(x.src || '') + '</span> · <a href="javascript:void(0)" onclick="shDetail(\'' + esc(x.uid) + '\')" style="color:#4338ca">打开这套</a>') + '</div>').addTo(M.sold);
  });
}
function shCompsHtml(it) {
  if (!(it.lat && it.lng)) return '';
  const cs = shCompSet(), opt = (vals, cur, f) => vals.map(v => '<option value="' + v + '"' + (v === cur ? ' selected' : '') + '>' + f(v) + '</option>').join('');
  const sel = 'font-size:13px;padding:3px 6px;border:1px solid #cbd5e1;border-radius:6px;background:#fff';
  return '<div style="font-size:13px;color:#334155;display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:8px">范围'
    + '<select style="' + sel + '" onchange="shCompSave(\'radius\',this.value)">' + opt([300, 500, 800, 1000, 1500], cs.radius, v => v + ' 米内') + '</select>或同一条街，时间'
    + '<select style="' + sel + '" onchange="shCompSave(\'months\',this.value)">' + opt([3, 6, 12, 24, 0], cs.months, v => v ? '近 ' + v + ' 个月' : '不限') + '</select>'
    + '<a href="javascript:void(0)" onclick="shCompZoom()" style="color:#4338ca">地图缩到这个范围</a></div><div id="shComps" data-id="' + esc(it.id) + '"><div style="font-size:13px;color:#94a3b8">加载中…</div></div>';
}
function shCompSave(k, v) {
  const cs = shCompSet(); cs[k] = +v; try { localStorage.setItem('sh_comps', JSON.stringify(cs)); } catch (e) {}
  shCompsLoad(); shSalesDraw();
}
function shCompZoom() {
  if (!SH_MAP || !SH_MAP.ring) return;
  if (!SH_MAP.map.hasLayer(SH_MAP.sold)) SH_MAP.map.addLayer(SH_MAP.sold);
  SH_MAP.map.fitBounds(SH_MAP.ring.getBounds().pad(0.05));
  const el = document.getElementById('shMap'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
}
function shCompGo(lat, lng) {
  if (!SH_MAP) return;
  if (!SH_MAP.map.hasLayer(SH_MAP.sold)) SH_MAP.map.addLayer(SH_MAP.sold);
  SH_MAP.map.setView([lat, lng], Math.max(SH_MAP.map.getZoom(), 18.5));
  const el = document.getElementById('shMap'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
}
async function shCompsLoad() {
  const box = document.getElementById('shComps'); if (!box) return;
  const id = box.dataset.id, cs = shCompSet();
  let r = null; try { r = await api('/api/schoolhomes/comps?id=' + encodeURIComponent(id) + '&radius=' + cs.radius + '&months=' + cs.months); } catch (e) {}
  if (document.getElementById('shComps') !== box || box.dataset.id !== id) return;
  if (!r || !r.ok) { box.innerHTML = '<div style="font-size:13px;color:#94a3b8">可比成交没取到' + (r && r.reason ? '：' + esc(r.reason) : '（后端接口没回应）') + '</div>'; return; }
  if (r.note) { box.innerHTML = '<div style="font-size:13px;color:#94a3b8">' + esc(r.note) + '</div>'; return; }
  const rows = r.rows || [], me = r.me || {}, rule = r.similar_rule || {};
  const sum = (t, s) => !s || !s.n ? '<b>' + t + '</b> 0 笔' : '<b>' + t + '</b> ' + s.n + ' 笔' + (s.priced < s.n ? '（' + s.priced + ' 笔有价）' : '')
    + (s.median ? '，成交价中位 <b>' + shMoney(Math.round(s.median)) + '</b>' + (s.priced > 1 ? '（' + shMoney(s.low) + ' – ' + shMoney(s.high) + '）' : '') : '')
    + (s.rv_ratio ? '，成交价 ÷ 政府估值 中位 <b>' + s.rv_ratio.toFixed(2) + '</b>' : '') + (s.per_floor ? '，每㎡建面中位 $' + Math.round(s.per_floor).toLocaleString() : '');
  let h = '<div style="font-size:13px;color:#334155;line-height:1.85;background:#f8fafc;border:1px solid #eef0f3;border-radius:8px;padding:8px 14px;margin-bottom:8px">' + sum('类似的', r.like) + '<br>' + sum('全部', r.all)
    + '<br><span style="color:#94a3b8">本房：' + [(me.beds != null ? me.beds + ' 卧' : ''), (me.floor_area ? '建面 ' + Math.round(me.floor_area) + '㎡' : ''), (me.land_area ? '地面 ' + Math.round(me.land_area) + '㎡' : ''), esc(me.title_type || ''), (me.rv ? '政府估值 ' + shMoney(me.rv) : '')].filter(Boolean).join(' · ')
    + '。「类似」= 卧室差 ' + rule.beds + ' 间以内、建面差 ' + rule.floor_pct + '% 以内、地面差 ' + rule.land_pct + '% 以内、产权类型相同，且不是空地、打包或建成前的成交；有一边不知道的那一项不比。</span></div>';
  if (!rows.length) { box.innerHTML = h + '<div style="font-size:13px;color:#94a3b8">这个范围和时间里库里没有成交记录。可以把时间或半径放宽。</div>'; return; }
  const foot = '<div style="font-size:11.5px;color:#94a3b8;line-height:1.6;margin-top:6px">同街的排在前面，其余按距离。灰色的不算「类似」，说明里写了差在哪。数据只有已采校网内的成交（挂牌网站的已售列表给最近 12 个月，之后每次采集累积），校网外的邻居不在里面；「未公开」是挂牌网站还没放出成交价。</div>';
  if (shMob()) {
    box.innerHTML = h + rows.map(x => {
      const notes = (x.similar ? [] : x.why).concat(x.src !== '已售列表' ? [x.src] : []);
      const l2 = [x.dist + ' 米', [(x.beds != null ? x.beds + ' 卧' : ''), (x.baths ? x.baths + ' 浴' : '')].filter(Boolean).join(' '), (x.floor_area ? '建 ' + Math.round(x.floor_area) + '㎡' : ''), (x.land_area ? '地 ' + Math.round(x.land_area) + '㎡' : ''),
        (x.price && x.floor_area ? '每㎡ $' + Math.round(x.price / x.floor_area).toLocaleString() : ''), (x.rv ? '政府估值 ' + shMoney(x.rv) + (x.price ? '（成交是它的 ' + (x.price / x.rv).toFixed(2) + ' 倍）' : '') : '')].filter(Boolean).join(' · ');
      return '<div class=shcomp style="' + (x.similar ? '' : 'color:#94a3b8') + '"><div style="display:flex;gap:8px;align-items:baseline"><a href="javascript:void(0)" onclick="shCompGo(' + x.lat + ',' + x.lng + ')" style="flex:1;min-width:0;font-weight:600;color:' + (x.similar ? '#0f172a' : '#94a3b8') + ';text-decoration:none">' + esc(x.address || '') + '</a>'
        + '<b style="white-space:nowrap;color:' + (x.similar ? '#0f172a' : '#94a3b8') + '">' + (x.price ? shMoney(x.price) : '未公开') + '</b></div>'
        + '<div style="font-size:12px;margin-top:2px">' + esc(x.date) + (x.same_street ? ' <span style="font-size:11px;color:#1d4ed8;background:#dbeafe;border-radius:4px;padding:0 4px">同街</span>' : '') + (x.similar ? ' <span style="font-size:11px;color:#166534;background:#dcfce7;border-radius:4px;padding:0 4px">类似</span>' : '') + ' · ' + l2 + '</div>'
        + (notes.length ? '<div style="font-size:11.5px;color:#94a3b8;margin-top:1px">' + esc(notes.join('、')) + '</div>' : '') + '</div>';
    }).join('') + foot;
    return;
  }
  const th = t => '<th style="padding:6px 8px;font-size:12px;color:#64748b;font-weight:600;text-align:left;white-space:nowrap;border-bottom:1px solid #e2e8f0">' + t + '</th>';
  const td = (v, x) => '<td style="padding:6px 8px;font-size:13px;white-space:nowrap;border-bottom:1px solid #f1f5f9;' + (x || '') + '">' + v + '</td>';
  h += '<div style="overflow-x:auto"><table style="border-collapse:collapse;width:100%"><tr>' + ['地址', '距离', '成交日期', '成交价', '户型', '建面', '地面', '每㎡建面', '政府估值', '成交÷估值', '说明'].map(th).join('') + '</tr>'
    + rows.map(x => {
      const notes = (x.similar ? [] : x.why).concat(x.src !== '已售列表' ? [x.src] : []);
      return '<tr style="' + (x.similar ? '' : 'color:#94a3b8') + '">'
        + td('<a href="javascript:void(0)" onclick="shCompGo(' + x.lat + ',' + x.lng + ')" style="color:' + (x.similar ? '#0f172a' : '#94a3b8') + ';text-decoration:none;border-bottom:1px dotted #cbd5e1" title="在地图上看">' + esc(x.address || '') + '</a>'
          + (x.same_street ? ' <span style="font-size:11px;color:#1d4ed8;background:#dbeafe;border-radius:4px;padding:0 4px">同街</span>' : '') + (x.similar ? ' <span style="font-size:11px;color:#166534;background:#dcfce7;border-radius:4px;padding:0 4px">类似</span>' : '')
          + (/^https:\/\//.test(x.url || '') ? ' <a href="' + esc(x.url) + '" target="_blank" rel="noopener noreferrer" style="color:#94a3b8;text-decoration:none">↗</a>' : ''))
        + td(x.dist + ' 米') + td(esc(x.date)) + td(x.price ? '<b>' + shMoney(x.price) + '</b>' : '未公开')
        + td([(x.beds != null ? x.beds + ' 卧' : ''), (x.baths ? x.baths + ' 浴' : '')].filter(Boolean).join(' '))
        + td(x.floor_area ? Math.round(x.floor_area) + '㎡' : '') + td(x.land_area ? Math.round(x.land_area) + '㎡' : '')
        + td(x.price && x.floor_area ? '$' + Math.round(x.price / x.floor_area).toLocaleString() : '') + td(x.rv ? shMoney(x.rv) : '') + td(x.price && x.rv ? (x.price / x.rv).toFixed(2) : '')
        + td(esc(notes.join('、')), 'white-space:normal;min-width:150px;font-size:12px;color:#94a3b8') + '</tr>';
    }).join('') + '</table></div>'
    + '<div style="font-size:11.5px;color:#94a3b8;line-height:1.6;margin-top:6px">同街的排在前面，其余按距离。灰色的行不算「类似」，说明里写了差在哪。数据只有已采校网内的成交（挂牌网站的已售列表给最近 12 个月，之后每次采集累积），校网外的邻居不在里面；「未公开」是挂牌网站还没放出成交价。</div>';
  box.innerHTML = h;
}
// 发布到个人主页(只有管理员看得到按钮):发布 / 撤下一套 → 后端重新生成公开页并推送,约一分钟后公网可见
async function shPub(id, on) {
  if (SH.pubBusy) return;
  const it = SH.items.find(x => x.id === id) || {};
  if (!confirm(on ? '把「' + (it.address || id) + '」发布到主页的公开页？\n照片、评分、地图和周边成交会放到公网上，任何人都能看到。' : '把「' + (it.address || id) + '」从公开页撤下？')) return;
  SH.pubBusy = true; const btn = document.getElementById('shPubBtn'); if (btn) btn.textContent = on ? '发布中…（约半分钟）' : '撤下中…';
  let r = null; try { r = await api('/api/schoolhomes/publish', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: id, on: !!on }) }); } catch (e) {}
  SH.pubBusy = false;
  if (!r || !r.ok) { toast((on ? '发布' : '撤下') + '没成功：' + ((r && (r.reason || r.error)) || '后端没回应')); if (btn) btn.textContent = on ? '发布到主页' : '撤下'; return; }
  if (on) it.pub = r.at || '1'; else delete it.pub;
  toast(on ? '已发布，约一分钟后公网可见' : '已撤下，约一分钟后公网上消失');
  shDraw(); shDetail(id);
}
async function shPubSync() {
  if (SH.pubBusy) return; if (!confirm('把已发布的房源按库里最新的数据重新生成一遍并推送到公开页？')) return;
  SH.pubBusy = true; toast('正在同步公开页…');
  let r = null; try { r = await api('/api/schoolhomes/publish', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sync: true }) }); } catch (e) {}
  SH.pubBusy = false;
  toast(r && r.ok ? (r.pushed ? '公开页已更新（' + r.n + ' 套），约一分钟后生效' : '公开页已是最新（' + r.n + ' 套）') : '同步没成功：' + ((r && (r.reason || r.error)) || '后端没回应'));
}
// ===== 详情里的「视频号描述」:按库里的字段自动拼一段纯文字(参数 / 对口学区 / 评分卡),可以改、保存、复制去视频号 =====
let SH_VD = null;      // 当前这套:{id, auto: 自动生成的, saved: 库里存的那份(没有就是 null)}
function shVdescGen(it) {
  const s = it.score || {}, dims = s.dims || {}, part = (d, name) => { const ps = (dims[d] || {}).parts || {}; const k = Object.keys(ps).find(k => ps[k].name === name); return k && ps[k].known ? ps[k] : null; };
  const wan = v => v ? '$' + (Math.round(v / 1000) / 10) + ' 万' : '', L = [];
  const tk = shTitleKind(it.title_type), zone = part('land', '规划分区'), landP = part('land', '土地面积'), slope = part('land', '地势');
  L.push('好房共赏', it.address || '');      // 第一行固定是「好房共赏」(用户 2026-12-13 定)
  // 地址下面一行短标签(放视频头图用):校网、户型、土地、分区、新房、近海、产权、综合分,有哪样写哪样,最多 6 个
  const hi = SH.schools.filter(x => x.level === '高中' && (it.zones || it.schools || []).includes(x.id)).map(x => shShort(x.name))[0];
  const landN = it.land_area ? Math.round(it.land_area) : (landP ? parseInt(String(landP.value), 10) : 0), sea = part('location', '到海边'), seaM = sea ? parseInt(String(sea.value).replace(/[^0-9]/g, ''), 10) : 0;
  const tags = [hi ? hi + ' 校网' : '', it.beds != null ? it.beds + ' 卧' + (it.baths != null ? ' ' + it.baths + ' 浴' : '') : '', landN ? '土地 ' + landN + '㎡' : '', zone ? String(zone.value) : '',
    it.year_built >= new Date().getFullYear() - 12 ? it.year_built + ' 年建' : '', seaM && seaM <= 500 ? '离海 ' + seaM + ' 米' : '', tk === 'freehold' ? '永久产权' : '', s.total != null ? '综合评分 ' + Math.round(s.total) : ''].filter(Boolean).slice(0, 6);
  for (let i = 0; i < tags.length; i += 3) L.push(tags.slice(i, i + 3).join(' | '));      // 每三个标签一行
  L.push('', '【房屋参数】');
  const add = (k, v) => { if (v) L.push(k + '：' + v); };
  add('户型', [(it.beds != null ? it.beds + ' 卧' : ''), (it.baths != null ? it.baths + ' 浴' : ''), (it.cars != null ? it.cars + ' 车位' : '')].filter(Boolean).join(' '));
  add('建筑面积', it.floor_area ? Math.round(it.floor_area) + ' ㎡' : '');
  add('土地面积', it.land_area ? Math.round(it.land_area) + ' ㎡' : (landP ? String(landP.value) : ''));
  add('地契', it.title_type ? (tk ? SH_TITLE_CN[tk] + '（' + it.title_type + '）' : it.title_type) : '');
  add('规划分区', it.unitary_zone ? (zone ? zone.value + '（' + it.unitary_zone.replace(/^Residential\s*-\s*/, '') + '）' : it.unitary_zone) : '');
  add('建造', it.year_built ? it.year_built + ' 年' : '');
  add('地势', slope ? String(slope.value) : '');
  add('政府估值', it.rv ? wan(it.rv) + (it.land_value ? '（其中土地 ' + wan(it.land_value) + '）' : '') : '');
  add('挂牌方式', it.sale ? '' : (it.price_display || ''));
  // 对口学区:有网站「In zone」清单就用它(校网内的全部公立学校),没有就用我们关注清单里认出来的
  const lv = y => /^(9|10|11)-/.test(y) ? '高中' : /^7-(8|10)$/.test(y) ? '初中' : /^1-/.test(y) ? '小学' : (/^7-/.test(y) ? '中学' : '学校');
  const zin = ((it.school_zones || {}).in || []).slice().sort((a, b) => ['高中', '中学', '初中', '小学', '学校'].indexOf(lv(a.years)) - ['高中', '中学', '初中', '小学', '学校'].indexOf(lv(b.years)));
  const sch = zin.length ? zin.map(x => lv(x.years) + '：' + x.name + '（' + [x.years ? x.years + ' 年级' : '', x.decile != null ? 'Decile ' + x.decile : '', x.km != null ? '距离 ' + x.km + ' 公里' : ''].filter(Boolean).join('，') + '）')
    : SH.schools.filter(x => (it.zones || it.schools || []).includes(x.id)).map(x => (x.level || '学校') + '：' + x.name);
  if (sch.length) { L.push('', '【对口学区】'); sch.forEach(x => L.push(x)); }
  if (s.total != null && s.dims) {
    L.push('', '【评分卡】综合 ' + s.total + ' / 100');
    SH_DIMS.forEach(x => { const d = dims[x[0]]; if (!d) return;
      const ps = Object.keys(d.parts || {}).map(k => d.parts[k]).filter(p => p.known).map(p => p.name + ' ' + String(p.value).replace(/^推断[:：]/, ''));
      L.push(x[1] + ' ' + d.score + ' / 10' + (ps.length ? '：' + ps.join('；') : '')); });
    (s.penalties || []).forEach(p => L.push('扣分 −' + p.pts + '：' + (p.note || '')));
    (s.flags || []).forEach(f => L.push('提示：' + f));
    L.push('', '评分按公开数据做的初筛，不是估值，买房前请自己核实并看 LIM 报告。');
  }
  return L.join('\n');
}
function shVdescHtml(it) {
  if (SH_PUB) return '';
  SH_VD = { id: it.id, auto: shVdescGen(it), saved: (it.vdesc || {}).text || null, at: (it.vdesc || {}).at || '' };
  const btn = (t, fn, pri) => '<span onclick="' + fn + '" style="cursor:pointer;white-space:nowrap;padding:6px 14px;border-radius:8px;font-size:13px;font-weight:600;' + (pri ? 'background:#4338ca;color:#fff' : 'background:#f1f5f9;color:#475569') + '">' + t + '</span>';
  return '<textarea id=shVd oninput="shVdescState()" style="width:100%;box-sizing:border-box;min-height:300px;padding:12px 14px;border:1px solid #e2e8f0;border-radius:10px;font-size:13.5px;line-height:1.7;font-family:inherit;color:#0f172a;resize:vertical">' + esc(SH_VD.saved || SH_VD.auto) + '</textarea>'
    + '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:8px">' + btn('复制', 'shVdescCopy()', 1) + (SH.canPub ? btn('保存修改', 'shVdescSave()') : '') + btn('重新自动生成', 'shVdescReset()')
    + '<span id=shVdSt style="font-size:12px;color:#94a3b8"></span></div>';
}
function shVdescState() {
  const t = document.getElementById('shVd'), st = document.getElementById('shVdSt'); if (!t || !st || !SH_VD) return;
  const v = t.value, base = SH_VD.saved || SH_VD.auto, n = v.length;
  st.innerHTML = n + ' 字 · ' + (v !== base ? '<span style="color:#b45309">有改动还没保存</span>' : SH_VD.saved ? (SH_VD.saved === SH_VD.auto ? '已保存' : '这是你改过并保存的版本（' + esc(String(SH_VD.at).slice(0, 10)) + '）' + '，房源数据或评分后来变了的话不会自动跟着变，点「重新自动生成」看最新的') : '自动生成的，可以直接改')
    + (n > 1000 ? ' · <span style="color:#b91c1c">超过 1000 字，视频号描述可能放不下</span>' : '');
}
async function shVdescCopy() {
  const t = document.getElementById('shVd'); if (!t) return;
  try { await navigator.clipboard.writeText(t.value); } catch (e) { t.select(); try { document.execCommand('copy'); } catch (e2) { toast('复制没成功，请手动全选复制'); return; } }
  toast('已复制，可以粘贴到视频号');
}
async function shVdescSave(text) {
  const t = document.getElementById('shVd'); if (!t || !SH_VD) return;
  const v = text === undefined ? t.value.trim() : text;
  let r = null; try { r = await api('/api/schoolhomes/vdesc', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: SH_VD.id, text: v === SH_VD.auto ? '' : v }) }); } catch (e) {}
  if (!r || !r.ok) { toast('保存没成功：' + ((r && r.reason) || '后端没回应')); return false; }
  SH_VD.saved = r.vdesc ? r.vdesc.text : null; SH_VD.at = r.vdesc ? r.vdesc.at : '';
  if (text === undefined) toast('已保存'); shVdescState(); return true;
}
async function shVdescReset() {
  const t = document.getElementById('shVd'); if (!t || !SH_VD) return;
  if (t.value !== SH_VD.auto && !confirm('用最新数据重新生成，现在框里的内容' + (SH_VD.saved ? '和保存过的那份' : '') + '会被替换，确定吗？')) return;
  if (SH_VD.saved && SH.canPub && (await shVdescSave('')) === false) return;
  t.value = SH_VD.auto; shVdescState();
}
const SH_HIDE_CONTACT = true;      // 详情里的「中介」和「链接」两行先不显示(用户 2026-12-08 定,要录视频);改成 false 就恢复
function shClose() { document.getElementById('modal').classList.remove('show'); if (SH_PUB) { try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {} } }
async function shDetail(id) {
  const b = document.getElementById('modalBox'); if (!b) return;
  b.style.width = 'min(1180px,96vw)'; b.style.maxWidth = '96vw'; b.style.maxHeight = '94vh'; b.style.overflowY = 'auto';
  b.innerHTML = '<div style="padding:30px;text-align:center;color:#94a3b8">加载中…</div>';
  document.getElementById('modal').classList.add('show');
  const mo = document.getElementById('modal');      // 点弹窗外面的遮罩关闭(只对学区房详情生效:别的弹窗共用这个遮罩,里面可能有填到一半的表单)
  mo.onclick = e => { if (e.target === mo && mo.querySelector('#sh3d,#shMap,#shComps')) mo.classList.remove('show'); };
  if (SH_PUB) { try { history.replaceState(null, '', '#h=' + id); } catch (e) {} mo.onclick = e => { if (e.target === mo) shClose(); }; }
  let r = null; try { r = await api('/api/schoolhomes/item?id=' + encodeURIComponent(id)); } catch (e) {}
  const it = (r && r.item) || SH.items.find(x => x.id === id); if (!it) { b.innerHTML = '<div style="padding:30px;text-align:center;color:#94a3b8">没有这套</div>'; return; }
  const kv = (k, v) => v ? '<div style="font-size:13.5px;line-height:1.9;display:flex;gap:8px"><span style="color:#94a3b8;flex:0 0 76px">' + k + '</span><span style="min-width:0">' + v + '</span></div>' : '';
  const sec = (t, h) => h ? '<div style="margin-top:18px"><div style="font-size:14px;font-weight:700;color:#0f172a;margin-bottom:8px">' + t + '</div>' + h + '</div>' : '';
  const link = (u, t) => /^https:\/\//.test(u || '') ? '<a href="' + esc(u) + '" target="_blank" rel="noopener noreferrer" style="color:#4338ca">' + t + ' ↗</a>' : '';
  const days = shDays(it), tk = shTitleKind(it.title_type), ref = shRef(it), drop = shDrop(it);
  const hist = (it.price_hist || []).length > 1 ? (it.price_hist || []).map(h => esc(String(h.at || '').slice(0, 10)) + ' ' + esc(h.display || '') + (h.search ? '（参考价 $' + shWan(h.search) + '）' : '')).join(' → ') : '';
  const zones = SH.schools.filter(s => (it.zones || it.schools || []).includes(s.id)).map(s => '<span style="display:inline-block;min-width:34px;font-size:11.5px;color:' + (SH_LV[s.level] || SH_LV['高中'])[1] + '">' + esc(s.level || '') + '</span>' + esc(s.name) + (!(it.schools || []).includes(s.id) ? ' <span style="color:#166534">✓ 网站说明里点名</span>' : it.zone_ok && it.zone_ok[s.id] === true ? ' <span style="color:#166534">✓ 网站说明里确认</span>' : it.zone_ok && it.zone_ok[s.id] === false ? ' <span style="color:#991b1b">网站说明里没提到，需自己核对</span>' : ' <span style="color:#94a3b8">（详情还没采，未确认）</span>')).join('<br>');
  const schoolsAns = ((it.faq || []).find(q => q.key === 'schools') || {}).answer || '';
  const agents = (it.agents || []).map(a => esc(a.name || '') + (a.phone ? ' ' + esc(a.phone) : '') + (a.email ? ' · ' + esc(a.email) : '')).join('<br>');
  const maps = (it.lat && it.lng) ? link('https://www.google.com/maps?q=' + encodeURIComponent(it.lat + ',' + it.lng), '地图') : '';
  const gal = shGalHtml(it);
  const soldLine = it.sale ? '<div style="font-size:22px;font-weight:700;color:#166534;margin-bottom:2px">' + (it.sale.price ? '成交 ' + shMoney(it.sale.price) : '已售，成交价未公开')
      + '<span style="font-size:13px;font-weight:400;color:#64748b;margin-left:8px">' + esc(it.sale.date || '') + (it.sale.listing === false ? ' · 没在挂牌网站挂牌，只有公开成交记录' : '') + '</span></div>' : '';
  const facts = '<div>' + soldLine + '<div style="font-size:' + (it.sale ? '14px;font-weight:600;color:#64748b' : '22px;font-weight:700;color:#0f172a') + ';margin-bottom:2px">' + (it.sale ? '挂牌时：' : '') + esc(it.price_display || '未标价') + '</div>'
      + '<div style="font-size:12.5px;color:#64748b;margin-bottom:10px">' + [it.price_method ? esc(it.price_method) : '', ref ? '参考价 ' + shMoney(ref) : '', drop ? '<span style="color:#b91c1c">参考价降了 ' + drop + '%</span>' : ''].filter(Boolean).join(' · ') + '</div>'
    + kv('户型', [(it.beds != null ? it.beds + ' 卧' : ''), (it.baths != null ? it.baths + ' 浴' : ''), (it.cars != null ? it.cars + ' 车位' : '')].filter(Boolean).join(' · ') + (it.category ? ' · ' + esc(it.category) : ''))
    + kv('面积', [(it.floor_area ? '建筑 ' + Math.round(it.floor_area) + ' ㎡' : ''), (it.land_area ? '土地 ' + Math.round(it.land_area) + ' ㎡' : '')].filter(Boolean).join(' · '))
    + kv('地契类型', it.title_type ? (tk ? SH_TITLE_CN[tk] + '（' : '') + esc(it.title_type) + (tk ? '）' : '') : (it.detail_at ? '' : '<span style="color:#94a3b8">详情还没采</span>'))
    + kv('建造', (it.year_built ? it.year_built + ' 年' : '') + (it.arch_style ? ' · ' + esc(it.arch_style) : ''))
    + kv('网站估价', it.avm && !SH_PUB ? shMoney(it.avm) + (it.avm_low && it.avm_high ? '（' + shMoney(it.avm_low) + ' – ' + shMoney(it.avm_high) + '）' : '') + (it.avm_at ? ' <span style="color:#94a3b8">' + esc(it.avm_at) + '</span>' : '') : '')
    + kv('政府估值', it.rv ? shMoney(it.rv) + (it.land_value ? '（土地 ' + shMoney(it.land_value) + (it.improvement_value ? ' · 建筑 ' + shMoney(it.improvement_value) : '') + '）' : '') + (it.rv_at ? ' <span style="color:#94a3b8">' + esc(it.rv_at) + '</span>' : '') : '')
    + kv('估计租金', it.rent_est ? shMoney(it.rent_est) + ' / 周' : '')
    + kv('地税', it.council_rates && it.council_rates.amount ? shMoney(it.council_rates.amount) + ' / 年' + (it.council_rates.year ? '（' + esc(it.council_rates.year) + '）' : '') : '')
    + kv('规划分区', esc(it.unitary_zone || ''))
    + kv('上市', it.listed_at ? esc(it.listed_at) + '，已挂 ' + days + ' 天' : '')
    + kv('开放日', esc(it.open_home_label || ''))
    + kv('标价变化', hist)
    + kv('上次成交', it.last_sold_date ? esc(it.last_sold_date) + (it.last_sold_price ? ' · ' + esc(it.last_sold_price) : '') : '')
    + kv('更早的成交', (it.prev_sales || []).map(x => esc(x.date || '') + ' ' + (x.price ? shMoney(x.price) : '价格未公开')).join('；'))
    + kv('状态', esc(it.status || '') + (it.gone_note ? ' <span style="color:#94a3b8">' + esc(it.gone_note) + '</span>' : ''))
    + kv('校网', zones + shZoneListHtml(it))
    + (SH_HIDE_CONTACT || SH_PUB ? '' : kv('中介', agents + (it.office_name ? (agents ? '<br>' : '') + '<span style="color:#64748b">' + esc(it.office_name.replace(/\s*\(Licensed[^)]*\)/g, '')) + '</span>' : ''))
    + kv('链接', [link(it.url, '挂牌网站原页面'), link(it.video_url, '视频'), link(it.three_d, '3D 看房'), link(it.external_url, '中介页面'), maps].filter(Boolean).join(' · ') + ' <span style="color:#94a3b8">（编号 ' + esc(it.id) + '）</span>'))
    + '</div>';
  const hl = (it.highlights || []).map(h => '<div style="font-size:13px;line-height:1.7;color:#334155"><b>' + esc(h.title || '') + '</b>' + (h.body ? '：' + esc(h.body) : '') + '</div>').join('');
  const recs = (it.public_records || []).length ? '<table style="border-collapse:collapse">' + it.public_records.map(x => '<tr><td style="padding:4px 14px 4px 0;font-size:12.5px;color:#94a3b8;white-space:nowrap;vertical-align:top">' + esc(x.label_cn || x.label) + '</td><td style="padding:4px 0;font-size:13px;color:#0f172a;white-space:pre-wrap">' + esc(x.value) + '</td></tr>').join('') + '</table>' : '';
  const FAQ_CN = { near_sold: '附近成交', histories: '这套房的历史', government: '政府记录', surroundings: '周边', neighborhood: '社区' };
  const faq = (it.faq || []).filter(q => q.key !== 'schools' && q.answer).map(q => '<div style="font-size:13px;line-height:1.7;color:#334155;margin-bottom:6px"><b>' + esc(FAQ_CN[q.key] || q.question || q.key) + '</b>：' + esc(q.answer) + '</div>').join('');
  b.scrollTop = 0;
  b.innerHTML = '<div class="shd shd-head" style="display:flex;align-items:flex-start;gap:8px;margin-bottom:12px"><div style="flex:1;min-width:0"><b class=shd-addr style="font-size:18px;line-height:1.4">' + esc(it.address || '') + '</b>'
    + '<div class=shd-teaser style="font-size:13px;color:#64748b;margin-top:2px">' + esc(it.teaser || '') + '</div></div>'
    + (SH.canPub && !SH_PUB ? '<span id=shPubBtn onclick="shPub(\'' + _srcEsc(it.id) + '\',' + (it.pub ? 0 : 1) + ')" style="cursor:pointer;white-space:nowrap;padding:6px 12px;border-radius:8px;font-size:13px;font-weight:600;' + (it.pub ? 'background:#f1f5f9;color:#475569">已发布 · 撤下' : 'background:#16a34a;color:#fff">发布到主页') + '</span>' : '')
    + '<span onclick="shClose()" class=shd-x style="cursor:pointer;color:#94a3b8;font-size:20px;line-height:1;padding:2px 4px">✕</span></div>'
    + (gal ? '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(340px,100%),1fr));gap:22px;align-items:start"><div style="min-width:0">' + gal + '</div>' + facts + '</div>' : facts)
    + sec('视频号描述', shVdescHtml(it))
    + sec('地块和地势', shMapHtml(it) + shSketchHtml(it))
    + sec('周边成交', shCompsHtml(it))
    + sec('评分卡', shScoreHtml(it))
    + sec('从描述里读到的', shAiHtml(it))
    + sec('校网说明（网站原话）', schoolsAns ? '<div style="font-size:13px;color:#334155;line-height:1.75;background:#f8fafc;border:1px solid #eef0f3;border-radius:8px;padding:10px 14px">' + esc(schoolsAns) + '</div>' : '')
    + sec('卖点', hl)
    + sec('描述', it.description ? '<div style="font-size:13.5px;color:#334155;line-height:1.75;white-space:pre-wrap;background:#f8fafc;border:1px solid #eef0f3;border-radius:8px;padding:12px 14px">' + esc(it.description) + '</div>'
                           : (SH_PUB ? '' : '<div style="font-size:13px;color:#94a3b8">详情还没采</div>'))
    + sec('公开记录', recs)
    + sec('网站给的其它说明', faq)
    + (SH_PUB ? '<div class=shcontact><b>想了解这套房，或者让我帮你看看别的？</b><div>加我微信 <b>wsblackmoon</b>（请说明来意）</div><img src="../assets/wechat-qr.png" alt="微信二维码" loading=lazy>'
        + '<p>以上内容整理自公开挂牌资料和政府公开数据，评分是按公开信息做的初筛，不是估值，也不构成购房建议；价格、面积、校网等以中介和官方记录为准，买房前请自己核实并看 LIM 报告。</p></div>' : '');
  shVdescState();
  shMapInit(it);
  shCompsLoad();
  sh3dInit(it);
}
