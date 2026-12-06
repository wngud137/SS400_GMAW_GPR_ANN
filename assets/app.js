/* SS400 GMAW GPR · ANN 통합 홈페이지 — 화면 제어 */
(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const NS = 'http://www.w3.org/2000/svg';
  const COLOR = { gpr: '#c8333b', ann: '#00877a', fem: '#333333', train: '#2b6cb0', val: '#e08a2b', test: '#3a8d4a' };
  const fmt = (v, n = 3) => (Number.isFinite(v) ? v.toFixed(n) : '–');
  const keyX = x => String(Number(x.toFixed(6)));          // fem_sections.json 키와 같은 x 표기
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  const state = {
    I: 200, v: 100, x: 10,
    mode: 'both',              // 단면 그래프 모델: gpr | ann | both
    showFem: true, showCp: false,
    playing: null,             // 재생 중인 입력 이름
    lockedRange: null,         // 재생 · 일시정지 중 고정 축 범위 {ymax, zmax}
    tab: 'data', metric: 'MAE', metricMode: 'both',   // 하단 지표 모델 선택은 위 그래프와 별개
    last: { gpr: null, ann: null, fem: null }
  };
  let GPR, ANN, FEM, SPLIT, TEST;

  // ------------------------------------------------------------------ 데이터 로딩 (상대 경로: /저장소명/ 아래에서도 동작)
  async function load() {
    const get = (p, t = 'json') => fetch(p).then(r => { if (!r.ok) throw Error(p + ' ' + r.status); return t === 'json' ? r.json() : r.arrayBuffer(); });
    const [gm, am, fem, split, test] = await Promise.all(['assets/data/gpr_model.json', 'assets/data/ann_model.json', 'assets/data/fem_sections.json',
      'assets/data/split.json', 'assets/data/test_eval.json'].map(p => get(p)));
    let L = null;
    try { L = new Float32Array(await get('assets/data/' + gm.gpc.L_file, 'bin')); if (L.length !== gm.gpc.n * (gm.gpc.n + 1) / 2) L = null; } catch (e) { L = null; }
    GPR = WeldModels.makeGPR(gm, L); GPR.hasL = !!L;
    ANN = WeldModels.makeANN(am);
    FEM = fem; SPLIT = split; TEST = test;
  }

  // ------------------------------------------------------------------ 입력 · 재생
  const INPUTS = [
    { id: 'I', name: '전류 I', unit: 'A', min: 150, max: 250, rate: 10 },        // 재생 속도 [단위/s]: 전 구간 약 10 s
    { id: 'v', name: '용접속도 v', unit: 'mm/min', min: 75, max: 125, rate: 5 },
    { id: 'x', name: '단면 위치 x', unit: 'mm', min: 10, max: 170, rate: 16 }];
  const ctl = {};
  function buildControls() {
    const box = $('#controls');
    for (const d of INPUTS) {
      const div = document.createElement('div'); div.className = 'ctl';
      div.innerHTML = `<div class="row1"><span class="name">${d.name}</span><small>${d.min}–${d.max} ${d.unit}</small></div>
        <input type="range" min="${d.min}" max="${d.max}" step="0.1" value="${state[d.id]}" aria-label="${d.name} 슬라이더">
        <div class="row2"><input type="number" min="${d.min}" max="${d.max}" step="0.1" value="${state[d.id]}" aria-label="${d.name} 숫자 입력">
        <span class="unit">${d.unit}</span>
        <button type="button" class="play" aria-pressed="false" data-play="${d.id}">재생</button>
        <button type="button" class="pause" data-pause="${d.id}" disabled>일시정지</button></div>`;
      box.append(div);
      const [range, num] = div.querySelectorAll('input'), play = div.querySelector('.play'), pause = div.querySelector('.pause');
      ctl[d.id] = { range, num, play, pause, d };
      range.addEventListener('input', () => { stopPlay(); setValue(d.id, +range.value, 'range'); userChange(); });
      num.addEventListener('input', () => { if (num.value !== '' && num.validity.valid) { stopPlay(); setValue(d.id, +num.value, 'num'); userChange(); } });
      num.addEventListener('change', () => { num.value = fmt(state[d.id], 1); });
      play.addEventListener('click', () => startPlay(d.id));
      pause.addEventListener('click', () => stopPlay());
    }
  }
  function setValue(id, v, from) {
    const d = ctl[id].d; v = Math.min(d.max, Math.max(d.min, Math.round(v * 10) / 10));
    state[id] = v;
    if (from !== 'range') ctl[id].range.value = v;
    if (from !== 'num') ctl[id].num.value = fmt(v, 1);
  }
  function userChange() { state.lockedRange = null; render(); }

  let raf = 0, lastT = 0, playPos = 0;
  function startPlay(id) {
    stopPlay();
    const d = ctl[id].d;
    if (state[id] >= d.max - 1e-9) setValue(id, d.min);      // 끝에서 누르면 처음부터
    state.playing = id; playPos = state[id];
    state.lockedRange = sweepRange(id);                        // 재생 구간 전체를 담는 축 범위로 고정
    ctl[id].play.setAttribute('aria-pressed', 'true'); ctl[id].pause.disabled = false;
    lastT = performance.now(); render();
    raf = requestAnimationFrame(step);
  }
  function step(t) {
    const id = state.playing; if (!id) return;
    const d = ctl[id].d, dt = Math.min(0.1, (t - lastT) / 1000); lastT = t;
    playPos = Math.min(d.max, playPos + d.rate * dt);
    setValue(id, playPos);
    render();
    if (playPos >= d.max - 1e-9) { stopPlay(); return; }      // 범위 끝에서 자동 정지
    raf = requestAnimationFrame(step);
  }
  function stopPlay() {
    if (raf) cancelAnimationFrame(raf); raf = 0;
    if (state.playing) { const c = ctl[state.playing]; c.play.setAttribute('aria-pressed', 'false'); c.pause.disabled = true; }
    state.playing = null;                                       // lockedRange는 유지: 멈춘 그림 그대로
    publish();
  }
  function publish() {                                          // 검증 스크립트가 읽는 현재 상태
    document.body.dataset.state = JSON.stringify({ I: state.I, v: state.v, x: state.x, mode: state.mode, playing: state.playing, fem: !!state.last.fem });
  }

  // ------------------------------------------------------------------ 예측 · FEM
  function visible() { return state.mode === 'both' ? ['gpr', 'ann'] : [state.mode]; }
  function predict(m, I, v, x) { return m === 'gpr' ? GPR.predict(I, v, x) : ANN.predict(I, v, x); }
  function femCase(I, v) {
    for (const [cid, c] of Object.entries(FEM.cases)) if (Math.abs(c.I_A - I) < 1e-6 && Math.abs(c.v_mm_min - v) < 1e-6) return cid;
    return null;
  }
  function femSection(I, v, x) {
    const cid = femCase(I, v); if (!cid) return { cid: null, sec: null };
    return { cid, sec: FEM.sections[cid + '|' + keyX(x)] || null };
  }
  function extent(res) {
    let y = 0, z = 0;
    for (const r of res) if (r && r.curve) { for (let i = 0; i < r.curve.y.length; i += 20) { y = Math.max(y, r.curve.y[i]); z = Math.max(z, r.curve.z[i]); } y = Math.max(y, r.curve.y[r.curve.y.length - 1]); }
    return { y, z };
  }
  function niceCeil(v) { const steps = [0.5, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 7, 8, 9, 10, 12, 14, 16, 18, 20]; return steps.find(s => s >= v) || Math.ceil(v); }
  function rangeFor(ey, ez) { return { ymax: niceCeil(Math.max(0.5, ey * 1.12)), zmax: niceCeil(Math.max(0.5, ez * 1.15)) }; }
  function sweepRange(id) {
    const d = ctl[id].d; let ey = 0, ez = 0;
    for (let k = 0; k <= 40; k++) {
      const val = state[id] + (d.max - state[id]) * k / 40, inp = { I: state.I, v: state.v, x: state.x }; inp[id] = val;
      const res = visible().map(m => predict(m, inp.I, inp.v, inp.x));
      const e = extent(res); ey = Math.max(ey, e.y); ez = Math.max(ez, e.z);
    }
    const f = femSection(state.I, state.v, state.x).sec;
    if (f && f.y) { ey = Math.max(ey, Math.max(...f.y)); ez = Math.max(ez, Math.max(...f.z)); }
    return rangeFor(ey, ez);
  }

  // ------------------------------------------------------------------ 단면 그래프
  function svgEl(tag, attrs, text) { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (text != null) e.textContent = text; return e; }
  function drawPlot(res, fem) {
    const svg = $('#plot'); svg.replaceChildren();
    const W = 720, H = 400, ml = 56, mr = 16, mt = 58, mb = 44;
    let R = state.lockedRange;
    if (!R) { const e = extent(Object.values(res)); let ey = e.y, ez = e.z; if (fem && fem.y && state.showFem) { ey = Math.max(ey, Math.max(...fem.y)); ez = Math.max(ez, Math.max(...fem.z)); } R = rangeFor(ey, ez); }
    const s = Math.min((W - ml - mr) / (2 * R.ymax), (H - mt - mb) / R.zmax);   // 같은 축척 (mm → px)
    const cx = ml + (W - ml - mr) / 2, top = mt;
    const X = y => cx + s * y, Y = z => top + s * z;
    const g = svgEl('g', {}); svg.append(g);
    const tick = niceCeil(Math.max(R.ymax, R.zmax) / 5) >= 2 ? (R.ymax > 8 ? 2 : 1) : (R.ymax > 2 ? 0.5 : 0.25);
    for (let y = -Math.floor(R.ymax / tick) * tick; y <= R.ymax + 1e-9; y += tick) {
      g.append(svgEl('line', { x1: X(y), x2: X(y), y1: Y(0), y2: Y(R.zmax), stroke: '#dde6e5' }));
      g.append(svgEl('text', { x: X(y), y: Y(R.zmax) + 16, 'text-anchor': 'middle', 'font-size': 12, fill: '#435d60' }, +y.toFixed(2)));
    }
    for (let z = 0; z <= R.zmax + 1e-9; z += tick) {
      g.append(svgEl('line', { x1: X(-R.ymax), x2: X(R.ymax), y1: Y(z), y2: Y(z), stroke: '#dde6e5' }));
      g.append(svgEl('text', { x: X(-R.ymax) - 6, y: Y(z) + 4, 'text-anchor': 'end', 'font-size': 12, fill: '#435d60' }, +z.toFixed(2)));
    }
    g.append(svgEl('line', { x1: X(-R.ymax), x2: X(R.ymax), y1: Y(0), y2: Y(0), stroke: '#7a8c8c', 'stroke-width': 1.5 }));
    g.append(svgEl('text', { x: X(0), y: H - 6, 'text-anchor': 'middle', 'font-size': 13, fill: '#142e31' }, 'y [mm] · 중심선에서 좌우 거리'));
    const zl = svgEl('text', { x: 14, y: top + (Y(R.zmax) - top) / 2, 'text-anchor': 'middle', 'font-size': 13, fill: '#142e31', transform: `rotate(-90 14 ${top + (Y(R.zmax) - top) / 2})` }, 'z [mm] · 표면에서 깊이');
    g.append(zl);
    const full = (ys, zs, stepN) => { const pts = []; for (let i = ys.length - 1; i >= 0; i -= stepN) pts.push([-ys[i], zs[i]]); for (let i = 0; i < ys.length; i += stepN) pts.push([ys[i], zs[i]]); pts.push([ys[ys.length - 1], zs[zs.length - 1]]); return pts.map(([a, b]) => `${X(a).toFixed(1)},${Y(b).toFixed(1)}`).join(' '); };
    const legend = [];
    if (fem && fem.y && state.showFem) {
      g.append(svgEl('polyline', { points: full(fem.y, fem.z, 1), fill: 'none', stroke: COLOR.fem, 'stroke-width': 2, 'stroke-dasharray': '6 4' }));
      legend.push(['FEM 1703 K 등온선', COLOR.fem, '6 4']);
    }
    for (const m of visible()) {
      const r = res[m]; if (!r || !r.curve || (m === 'gpr' && r.status === 'pred_no_melt')) continue;
      const solo = state.mode !== 'both';
      g.append(svgEl('polygon', { points: full(r.curve.y, r.curve.z, 10), fill: solo ? (m === 'gpr' ? 'rgba(200,51,59,.10)' : 'rgba(0,135,122,.12)') : 'none',
        stroke: COLOR[m], 'stroke-width': 2.6, 'stroke-dasharray': r.status === 'valid' ? '' : '3 3' }));
      legend.push([(m === 'gpr' ? 'GPR' : 'ANN') + (r.status === 'valid' ? ' 예측' : ' (형상 검사 불통과)'), COLOR[m], '']);
    }
    if (state.showCp) {
      for (const m of visible()) {
        const r = res[m]; if (!r || !r.cp) continue;
        const cp = WeldModels.controlPoints(r.cp);
        g.append(svgEl('polyline', { points: cp.map(([a, b]) => `${X(a)},${Y(b)}`).join(' '), fill: 'none', stroke: COLOR[m], 'stroke-dasharray': '4 3', 'stroke-width': 1.2, opacity: .8 }));
        cp.forEach(([a, b], i) => {
          if (m === 'gpr') g.append(svgEl('circle', { cx: X(a), cy: Y(b), r: 5, fill: COLOR.gpr, stroke: 'white', 'stroke-width': 1 }));
          else g.append(svgEl('rect', { x: X(a) - 4.5, y: Y(b) - 4.5, width: 9, height: 9, fill: COLOR.ann, stroke: 'white', 'stroke-width': 1 }));
          g.append(svgEl('text', { x: X(a) + 7, y: Y(b) + (m === 'gpr' ? -6 : 15), 'font-size': 12, fill: COLOR[m], 'font-weight': 600 }, (state.mode === 'both' ? (m === 'gpr' ? 'G·' : 'A·') : '') + 'P' + i));
        });
        legend.push([(m === 'gpr' ? 'GPR ● ' : 'ANN ■ ') + '제어점 P0~P3', COLOR[m], '4 3']);
      }
    }
    // 범례: 그래프 영역 위 띠 (곡선과 겹치지 않음)
    let lx = ml, ly = 14;
    legend.forEach(([t, c, dash]) => {
      const w = 40 + t.length * 11.5;
      if (lx + w > W - mr) { lx = ml; ly += 18; }
      g.append(svgEl('line', { x1: lx, x2: lx + 26, y1: ly, y2: ly, stroke: c, 'stroke-width': 2.4, 'stroke-dasharray': dash }));
      g.append(svgEl('text', { x: lx + 32, y: ly + 4, 'font-size': 12, fill: '#142e31' }, t));
      lx += w;
    });
    if (state.lockedRange) g.append(svgEl('text', { x: W - mr, y: H - 6, 'text-anchor': 'end', 'font-size': 11, fill: '#8a5a00' }, '축 범위 고정 (재생 구간 전체)'));
  }

  // ------------------------------------------------------------------ 결과 카드
  function card(m, r, fem) {
    const name = m === 'gpr' ? 'GPR' : 'ANN';
    let st = '', bad = false;
    if (r.status === 'valid') st = '유효 형상';
    else if (r.status === 'pred_no_melt') { st = 'GPC 무용융 판정 — 형상 없음'; bad = true; }
    else if (r.status === 'invalid_shape') { st = (m === 'gpr' ? 'GPR 형상 검사 불통과: ' : 'ANN 형상 검사 불통과: ') + r.reason; bad = true; }
    else { st = r.reason; bad = true; }
    if (m === 'gpr' && r.gpc) st += ` · GPC 용융 확률 p = ${r.gpc.p === null ? '–' : r.gpc.p.toFixed(3)}`;
    const show = m === 'ann' ? Number.isFinite(r.W) : r.status === 'valid' || r.status === 'pred_no_melt';
    const err = (v, f) => (fem && Number.isFinite(v) && f > 0 ? ` <span class="err">FEM 대비 ${((v - f) / f * 100 >= 0 ? '+' : '')}${((v - f) / f * 100).toFixed(2)} %</span>` : '');
    const vals = show ? `<div class="v">W ${fmt(r.W)} <span>mm</span>${err(r.W, fem && fem.W)}<br>D ${fmt(r.D)} <span>mm</span>${err(r.D, fem && fem.D)}<br>A ${fmt(r.A)} <span>mm²</span>${err(r.A, fem && fem.A)}</div>`
      : '<div class="v">W – · D – · A –</div>';
    return `<div class="card ${m}" data-model="${m}"><h4>${name}</h4>${vals}<div class="st${bad ? ' bad' : ''}">${esc(st)}</div></div>`;
  }
  function render() {
    const { I, v, x } = state;
    const res = {}; for (const m of visible()) res[m] = predict(m, I, v, x);
    state.last.gpr = res.gpr || null; state.last.ann = res.ann || null;
    const f = femSection(I, v, x), fem = f.sec && f.sec.status === 'valid' ? f.sec : null;
    state.last.fem = fem;
    drawPlot(res, fem);
    const fs = $('#fem-status');
    if (fem) { fs.className = 'status'; fs.textContent = `FEM 단면: 시험 케이스 ${f.cid}, x = ${keyX(x)} mm (공통 시험 530단면 중 하나)` + (state.showFem ? '' : ' — 표시 꺼짐'); }
    else if (f.sec) { fs.className = 'status none'; fs.textContent = `FEM 단면: ${f.cid}, x = ${keyX(x)} mm — ${f.sec.status}`; }
    else { fs.className = 'status none'; fs.textContent = '이 입력 조합의 FEM 단면 없음'; }
    let html = visible().map(m => card(m, res[m], fem)).join('');
    if (fem) html += `<div class="card fem" data-model="fem"><h4>FEM 기준 (${f.cid})</h4><div class="v">W ${fmt(fem.W)} <span>mm</span><br>D ${fmt(fem.D)} <span>mm</span><br>A ${fmt(fem.A)} <span>mm²</span></div><div class="st">원본 1703 K 등온선</div></div>`;
    $('#results').innerHTML = html;
    $('#coords').textContent = state.showCp ? visible().filter(m => res[m] && res[m].cp).map(m => (m === 'gpr' ? 'GPR ' : 'ANN ') + WeldModels.controlPoints(res[m].cp).map((p, i) => 'P' + i + ' (' + p.map(q => q.toFixed(3)).join(', ') + ')').join(' · ')).join('   |   ') : '';
    publish();
  }

  // ------------------------------------------------------------------ FEM 시험 단면 불러오기
  function buildLoader() {
    const cs = $('#fem-case'), xs = $('#fem-x');
    cs.innerHTML = Object.entries(FEM.cases).map(([c, d]) => `<option value="${c}">${c} (${d.I_A} A, ${d.v_mm_min} mm/min)</option>`).join('');
    xs.innerHTML = FEM.eval_x_mm.map(x => `<option value="${x}">${keyX(x)} mm</option>`).join('');
    const info = () => { const d = FEM.cases[cs.value]; $('#fem-case-info').textContent = `${cs.value}: I = ${d.I_A} A, v = ${d.v_mm_min} mm/min · 평가 위치 53개 중 선택`; };
    cs.onchange = info; info();
    $('#fem-load').onclick = () => {
      stopPlay(); const d = FEM.cases[cs.value];
      setValue('I', d.I_A); setValue('v', d.v_mm_min); setValue('x', +xs.value); userChange();
    };
  }

  // ------------------------------------------------------------------ 세그먼트 버튼
  function seg(sel, attr, onPick) {
    const box = $(sel);
    box.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b || !box.contains(b)) return;
      box.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b ? 'true' : 'false'));
      onPick(b.dataset[attr]);
    });
  }

  // ------------------------------------------------------------------ 하단: 작은 SVG 차트
  function axisChart({ width = 560, height = 260, xlab, ylab, xmin, xmax, ymin, ymax, xticks, yticks, draw, mt = 14 }) {
    const svg = svgEl('svg', { viewBox: `0 0 ${width} ${height}` });
    const ml = 58, mr = 14, mb = 44, X = v => ml + (v - xmin) / (xmax - xmin) * (width - ml - mr), Y = v => height - mb - (v - ymin) / (ymax - ymin) * (height - mt - mb);
    for (const t of yticks) { svg.append(svgEl('line', { x1: ml, x2: width - mr, y1: Y(t), y2: Y(t), stroke: '#e3ebea' })); svg.append(svgEl('text', { x: ml - 6, y: Y(t) + 4, 'text-anchor': 'end', 'font-size': 11, fill: '#435d60' }, t)); }
    for (const t of xticks || []) { svg.append(svgEl('line', { x1: X(t), x2: X(t), y1: mt, y2: height - mb, stroke: '#eef3f2' })); svg.append(svgEl('text', { x: X(t), y: height - mb + 15, 'text-anchor': 'middle', 'font-size': 11, fill: '#435d60' }, t)); }
    svg.append(svgEl('rect', { x: ml, y: mt, width: width - ml - mr, height: height - mt - mb, fill: 'none', stroke: '#b9c8c6' }));
    svg.append(svgEl('text', { x: ml + (width - ml - mr) / 2, y: height - 6, 'text-anchor': 'middle', 'font-size': 12, fill: '#142e31' }, xlab));
    svg.append(svgEl('text', { x: 14, y: mt + (height - mt - mb) / 2, 'text-anchor': 'middle', 'font-size': 12, fill: '#142e31', transform: `rotate(-90 14 ${mt + (height - mt - mb) / 2})` }, ylab));
    draw(svg, X, Y);
    return svg;
  }
  function marker(svg, kind, x, y, color, title) {
    let e;
    if (kind === 'circle') e = svgEl('circle', { cx: x, cy: y, r: 5, fill: color });
    else if (kind === 'square') e = svgEl('rect', { x: x - 5, y: y - 5, width: 10, height: 10, fill: color });
    else e = svgEl('polygon', { points: `${x},${y - 6} ${x - 6},${y + 5} ${x + 6},${y + 5}`, fill: color });
    if (title) e.append(svgEl('title', {}, title));
    svg.append(e);
  }

  // ------------------------------------------------------------------ [데이터 지표]
  function buildDataTab() {
    const c = SPLIT.counts, box = $('#tab-data');
    box.innerHTML = `<div class="cards">
      <div class="stat"><b>${c.train_conditions}개 조건 · ${c.train_sections_valid.toLocaleString()}개 단면</b><small>학습 (Train) — 모델 학습에 사용. Train ${c.train_sections_total.toLocaleString()}개 단면 중 D004 x = 10 mm 1개는 최소 크기 미만으로 형상 학습에서 제외</small></div>
      <div class="stat"><b>${c.val_conditions}개 조건 · ${c.val_sections}개 단면</b><small>검증 (Validation) — 설정 선택에 사용</small></div>
      <div class="stat"><b>${c.test_conditions}개 조건 · ${c.test_sections}개 단면</b><small>시험 (Test) — 공통 시험 평가 (10개 조건 × 53개 위치)</small></div>
      <div class="stat"><b>학습 위치 ${SPLIT.train_x_mm.length}개 · 평가 위치 ${SPLIT.eval_x_mm.length}개</b><small>평가 위치 중 공통 ${SPLIT.common_x_mm.length}개, 학습 위치 사이 ${SPLIT.between_eval_x_mm.length}개</small></div></div>
      <div class="charts"><div class="chart"><h4>64개 공정조건 배치 (전류–용접속도)</h4><div id="ch-split"></div></div>
      <div class="chart"><h4>단면 위치 x: 학습 위치 36개 · 평가 위치 53개</h4><div id="ch-pos"></div></div></div>`;
    const sp = axisChart({ xlab: '전류 I [A]', ylab: '용접속도 v [mm/min]', xmin: 145, xmax: 255, ymin: 72, ymax: 128, xticks: [150, 175, 200, 225, 250], yticks: [75, 87.5, 100, 112.5, 125],
      draw: (svg, X, Y) => {
        const kinds = { Train: ['circle', COLOR.train], Validation: ['square', COLOR.val], Test: ['triangle', COLOR.test] };
        for (const r of SPLIT.conditions) marker(svg, kinds[r.split][0], X(r.I_A), Y(r.v_mm_min), kinds[r.split][1], `${r.case_id} · ${r.I_A} A · ${r.v_mm_min} mm/min · ${r.split}`);
        [['Train', `학습 ${c.train_conditions}`], ['Validation', `검증 ${c.val_conditions}`], ['Test', `시험 ${c.test_conditions}`]].forEach(([k, t], i) => {
          marker(svg, kinds[k][0], 80 + i * 120, 22, kinds[k][1]); svg.append(svgEl('text', { x: 90 + i * 120, y: 26, 'font-size': 12, fill: '#142e31' }, t));
        });
      } });
    sp.setAttribute('aria-label', '공정조건 배치 산점도'); $('#ch-split').append(sp);
    const pos = axisChart({ height: 200, xlab: '단면 위치 x [mm]', ylab: '', xmin: 0, xmax: 180, ymin: 0, ymax: 3, xticks: [10, 30, 50, 70, 90, 110, 130, 150, 170], yticks: [],
      draw: (svg, X, Y) => {
        svg.append(svgEl('text', { x: 64, y: Y(2.2) - 12, 'font-size': 12, fill: COLOR.train }, `학습 위치 ${SPLIT.train_x_mm.length}개`));
        for (const x of SPLIT.train_x_mm) marker(svg, 'circle', X(x), Y(2.2), COLOR.train, `학습 x = ${x} mm`);
        svg.append(svgEl('text', { x: 64, y: Y(0.9) + 26, 'font-size': 12, fill: '#142e31' }, `평가 위치 ${SPLIT.eval_x_mm.length}개: ◆ 공통 ${SPLIT.common_x_mm.length}개 · | 학습 위치 사이 ${SPLIT.between_eval_x_mm.length}개`));
        for (const x of SPLIT.between_eval_x_mm) { const l = svgEl('line', { x1: X(x), x2: X(x), y1: Y(0.9) - 8, y2: Y(0.9) + 8, stroke: COLOR.val, 'stroke-width': 2 }); l.append(svgEl('title', {}, `평가 x = ${x} mm (학습 위치 사이)`)); svg.append(l); }
        for (const x of SPLIT.common_x_mm) { const p = svgEl('polygon', { points: `${X(x)},${Y(0.9) - 7} ${X(x) + 6},${Y(0.9)} ${X(x)},${Y(0.9) + 7} ${X(x) - 6},${Y(0.9)}`, fill: '#142e31' }); p.append(svgEl('title', {}, `평가 x = ${x} mm (학습 위치와 공통)`)); svg.append(p); }
      } });
    pos.setAttribute('aria-label', '학습 위치와 평가 위치'); $('#ch-pos').append(pos);
  }

  // ------------------------------------------------------------------ [평가지표] (test_comparison.csv 530단면)
  const Q = [['W', '폭 W', 'mm'], ['D', '깊이 D', 'mm'], ['A', '면적 A', 'mm²']];
  const MCOL = { gpr: '_pred', ann: '_ann' };
  function percentile(a, q) { const s = [...a].sort((x, y) => x - y), p = q / 100 * (s.length - 1), i = Math.floor(p); return i + 1 < s.length ? s[i] + (s[i + 1] - s[i]) * (p - i) : s[i]; }
  function computeMetrics() {
    const col = n => TEST.columns.indexOf(n), rows = TEST.rows, out = {};
    for (const m of ['gpr', 'ann']) {
      out[m] = {}; const apeAll = rows.map(() => [0, 0, 0]);
      Q.forEach(([q], qi) => {
        const t = rows.map(r => r[col(q + '_raw')]), p = rows.map(r => r[col(q + MCOL[m])]);
        const e = p.map((v, i) => v - t[i]), ape = e.map((v, i) => Math.abs(v) / t[i] * 100);
        ape.forEach((a, i) => { apeAll[i][qi] = a; });
        const imax = ape.indexOf(Math.max(...ape));
        out[m][q] = { MAE: e.reduce((s, v) => s + Math.abs(v), 0) / e.length, RMSE: Math.sqrt(e.reduce((s, v) => s + v * v, 0) / e.length),
          MAPE: ape.reduce((s, v) => s + v, 0) / ape.length, P95: percentile(ape, 95), MAXAPE: ape[imax], maxAt: rows[imax][0] + ', x = ' + keyX(rows[imax][1]) + ' mm',
          WITHIN5: ape.filter(a => a <= 5).length, n: ape.length, over: rows.filter((r, i) => ape[i] > 5).map(r => r[0] + ' x = ' + keyX(r[1]) + ' mm') };
      });
      const all = apeAll.map(a => a.every(v => v <= 5));
      out[m].ALL = { WITHIN5: all.filter(Boolean).length, n: rows.length, over: rows.filter((r, i) => !all[i]).map(r => r[0] + ' x = ' + keyX(r[1]) + ' mm') };
    }
    return out;
  }
  let METRICS;
  const MDEF = { PARITY: ['y = x 비교 — FEM 해석값 대 예측값', 'parity'], XWISE: ['x별 오차 — 위치마다 시험 10개 조건 평균 (세로선 = 학습 위치 36개)', 'xwise'], MAE: ['MAE', 'abs'], RMSE: ['RMSE', 'abs'], MAPE: ['MAPE (평균 절대 백분율 오차)', 'pct'], P95: ['P95 APE (절대 백분율 오차 95번째 백분위수)', 'pct'], MAXAPE: ['최대 APE', 'pct'], WITHIN5: ['절대 백분율 오차 5% 이내 단면 수', 'count'] };
  function barChart(cats, series, unit, title, fixedMax) {
    const vmax = fixedMax || Math.max(...series.flatMap(s => s.values)) * 1.18 || 1;
    const tks = []; const stepv = niceStep(vmax / 4); for (let t = 0; ; t += stepv) { tks.push(+t.toPrecision(3)); if (t >= vmax - 1e-12) break; }
    return axisChart({ width: 460, height: 250, mt: 34, xlab: '', ylab: unit, xmin: 0, xmax: cats.length, ymin: 0, ymax: tks[tks.length - 1], yticks: tks,
      draw: (svg, X, Y) => {
        const bw = 0.7 / series.length;
        cats.forEach((c, ci) => {
          svg.append(svgEl('text', { x: X(ci + 0.5), y: Y(0) + 16, 'text-anchor': 'middle', 'font-size': 12, fill: '#142e31' }, c));
          series.forEach((s, si) => {
            const v = s.values[ci], x0 = X(ci + 0.15 + si * bw), x1 = X(ci + 0.15 + (si + 1) * bw);
            const r = svgEl('rect', { x: x0 + 1, y: Y(v), width: Math.max(1, x1 - x0 - 2), height: Math.max(0, Y(0) - Y(v)), fill: s.color });
            r.append(svgEl('title', {}, `${s.name} ${c}: ${s.fmt(v)}`)); svg.append(r);
            svg.append(svgEl('text', { x: (x0 + x1) / 2, y: Y(v) - 4, 'text-anchor': 'middle', 'font-size': 10.5, fill: s.color }, s.fmt(v)));
          });
        });
        series.forEach((s, si) => { svg.append(svgEl('rect', { x: 64 + si * 80, y: 8, width: 12, height: 12, fill: s.color })); svg.append(svgEl('text', { x: 80 + si * 80, y: 18, 'font-size': 12, fill: '#142e31' }, s.name)); });
      } });
  }
  function niceStep(v) { const p = Math.pow(10, Math.floor(Math.log10(v))), f = v / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p; }
  function renderMetric() {
    const key = state.metric, models = state.metricMode === 'both' ? ['gpr', 'ann'] : [state.metricMode], [title, kind] = MDEF[key];
    const NM = { gpr: 'GPR', ann: 'ANN' }, digits = kind === 'abs' ? 4 : 3;
    const body = $('#metric-body');
    let head = `<div class="seg" id="metric-model" role="group" aria-label="평가지표 모델 선택">${['gpr', 'ann', 'both'].map(m => `<button type="button" data-mm="${m}" aria-pressed="${state.metricMode === m}">${m === 'both' ? '동시 비교' : NM[m]}</button>`).join('')}</div>
      <h3>${title} — 공통 시험 530단면 (10개 공정조건 × 53개 위치), FEM 기준값 동일</h3>`;
    if (kind === 'parity' || kind === 'xwise') {
      body.innerHTML = head + '<div class="charts" id="metric-charts"></div><p class="note" id="metric-note"></p>';
      if (kind === 'parity') renderParity(models); else renderXwise(models);
      seg('#metric-model', 'mm', m => { state.metricMode = m; renderMetric(); });
      document.body.dataset.metric = JSON.stringify({ metric: key, mode: state.metricMode });
      return;
    }
    let table = '', charts = '';
    if (kind !== 'count') {
      table = `<table><thead><tr><th>항목</th>${models.map(m => `<th class="${m}">${NM[m]}</th>`).join('')}<th>단위</th>${key === 'MAXAPE' ? models.map(m => `<th class="${m}">${NM[m]} 최대 위치</th>`).join('') : ''}</tr></thead><tbody>` +
        Q.map(([q, nm, u]) => `<tr><td>${nm}</td>${models.map(m => `<td class="${m}">${METRICS[m][q][key].toFixed(digits)}</td>`).join('')}<td>${kind === 'abs' ? u : '%'}</td>${key === 'MAXAPE' ? models.map(m => `<td class="${m}">${METRICS[m][q].maxAt}</td>`).join('') : ''}</tr>`).join('') + '</tbody></table>';
      const ser = models.map(m => ({ name: NM[m], color: COLOR[m], fmt: v => v.toFixed(digits), values: null }));
      if (kind === 'abs') {
        const a = barChart(['폭 W', '깊이 D'], ser.map((s, i) => ({ ...s, values: ['W', 'D'].map(q => METRICS[models[i]][q][key]) })), `${key} [mm]`);
        const b = barChart(['면적 A'], ser.map((s, i) => ({ ...s, values: [METRICS[models[i]].A[key]] })), `${key} [mm²]`);
        charts = [['폭 · 깊이 [mm]', a], ['면적 [mm²]', b]];
      } else {
        charts = [['폭 · 깊이 · 면적 [%]', barChart(['폭 W', '깊이 D', '면적 A'], ser.map((s, i) => ({ ...s, values: ['W', 'D', 'A'].map(q => METRICS[models[i]][q][key]) })), `${key === 'MAPE' ? 'MAPE' : key === 'P95' ? 'P95 APE' : '최대 APE'} [%]`)]];
      }
    } else {
      table = `<table><thead><tr><th>항목</th>${models.map(m => `<th class="${m}">${NM[m]} 통과 단면</th>`).join('')}${models.map(m => `<th class="${m}">${NM[m]} 5% 초과 단면</th>`).join('')}</tr></thead><tbody>` +
        [...Q, ['ALL', 'W·D·A 동시 (세 오차 모두 ≤ 5%)', '']].map(([q, nm]) => `<tr><td>${nm}</td>${models.map(m => `<td class="${m}">${METRICS[m][q].WITHIN5} / ${METRICS[m][q].n}</td>`).join('')}${models.map(m => `<td class="${m}">${METRICS[m][q].over.join(', ') || '없음'}</td>`).join('')}</tr>`).join('') + '</tbody></table>';
      const ser = models.map(m => ({ name: NM[m], color: COLOR[m], fmt: v => String(v), values: ['W', 'D', 'A', 'ALL'].map(q => METRICS[m][q].WITHIN5) }));
      charts = [['5% 이내 단면 수 (530개 중)', barChart(['폭 W', '깊이 D', '면적 A', '동시'], ser, '단면 수 [개]', 600)]];
    }
    body.innerHTML = head + table + '<div class="charts" id="metric-charts"></div><p class="note">APE = |예측 − FEM| ÷ FEM × 100. P95는 530개 APE의 95번째 백분위수(선형 보간). 집계는 test_comparison.csv의 W_raw·D_raw·A_raw(FEM), W_pred·D_pred·A_pred(GPR), W_ann·D_ann·A_ann(ANN)로 계산하며 위쪽 슬라이더와 무관합니다.</p>';
    const box = $('#metric-charts');
    for (const [t, svg] of charts) { const d = document.createElement('div'); d.className = 'chart'; d.innerHTML = `<h4>${t}</h4>`; d.append(svg); box.append(d); }
    seg('#metric-model', 'mm', m => { state.metricMode = m; renderMetric(); });
    document.body.dataset.metric = JSON.stringify({ metric: key, mode: state.metricMode });
  }

  // ------------------------------------------------------------------ [y = x 비교] · [x별 오차]
  const SMALL_W = 4.0;                 // 노트북 small_width_mm: FEM 폭 4 mm 미만 = 작은 단면
  const NM2 = { gpr: 'GPR', ann: 'ANN' };
  function niceTicks(lo, hi, n = 5) { const st = niceStep((hi - lo) / n), out = []; for (let t = Math.ceil(lo / st - 1e-9) * st; t <= hi + 1e-9; t += st) out.push(+t.toPrecision(4)); return out; }
  function renderParity(models) {
    const col = n => TEST.columns.indexOf(n), rows = TEST.rows, box = $('#metric-charts');
    box.classList.add('parity');
    const nSmall = rows.filter(r => r[col('W_raw')] < SMALL_W).length;
    for (const [q, nm, u] of Q) {
      const t = rows.map(r => r[col(q + '_raw')]);
      const all = [...t, ...models.flatMap(m => rows.map(r => r[col(q + MCOL[m])]))];
      const mn = Math.min(...all), mx = Math.max(...all), pad = 0.06 * (mx - mn), lo = Math.max(0, mn - pad), hi = mx + pad;
      const tk = niceTicks(lo, hi, 5);
      const svg = axisChart({ width: 380, height: 366, xlab: `FEM 해석 ${nm} [${u}]`, ylab: `예측 ${nm} [${u}]`, xmin: lo, xmax: hi, ymin: lo, ymax: hi, xticks: tk, yticks: tk,
        draw: (svg, X, Y) => {
          svg.append(svgEl('line', { x1: X(lo), y1: Y(lo), x2: X(hi), y2: Y(hi), stroke: '#555', 'stroke-dasharray': '6 4', 'stroke-width': 1.2 }));
          for (const m of [...models].reverse()) {
            rows.forEach(r => {
              const f = r[col(q + '_raw')], p = r[col(q + MCOL[m])], small = r[col('W_raw')] < SMALL_W, ape = (p - f) / f * 100;
              const c = svgEl('circle', { cx: X(f), cy: Y(p), r: small ? 5 : 2.6, fill: COLOR[m], 'fill-opacity': small ? 0.95 : 0.5,
                stroke: small ? '#111' : 'none', 'stroke-width': small ? 1.3 : 0, 'data-model': m, 'data-small': small ? 1 : 0 });
              c.append(svgEl('title', {}, `${NM2[m]} · ${r[0]} x = ${keyX(r[1])} mm · FEM ${f.toFixed(3)} / 예측 ${p.toFixed(3)} ${u} (${ape >= 0 ? '+' : ''}${ape.toFixed(2)} %)`));
              svg.append(c);
            });
          }
          let ly = 24; const lx = X(lo) + 10;
          for (const m of models) { svg.append(svgEl('circle', { cx: lx, cy: ly, r: 3, fill: COLOR[m], 'fill-opacity': .6 })); svg.append(svgEl('text', { x: lx + 9, y: ly + 4, 'font-size': 11, fill: '#142e31' }, `${NM2[m]} 평가 단면 (N=${rows.length})`)); ly += 15; }
          svg.append(svgEl('circle', { cx: lx, cy: ly, r: 5, fill: '#fff', stroke: '#111', 'stroke-width': 1.3 })); svg.append(svgEl('text', { x: lx + 9, y: ly + 4, 'font-size': 11, fill: '#142e31' }, `작은 단면 W < 4 mm (${nSmall})`)); ly += 15;
          svg.append(svgEl('line', { x1: lx - 6, x2: lx + 6, y1: ly, y2: ly, stroke: '#555', 'stroke-dasharray': '4 3' })); svg.append(svgEl('text', { x: lx + 9, y: ly + 4, 'font-size': 11, fill: '#142e31' }, 'y = x'));
        } });
      svg.setAttribute('aria-label', `${nm} y = x 비교`);
      const d = document.createElement('div'); d.className = 'chart'; d.dataset.q = q; d.innerHTML = `<h4>${nm} [${u}]</h4>`; d.append(svg); box.append(d);
    }
    $('#metric-note').textContent = `공통 시험 530단면 (10개 공정조건 × 53개 위치). 가로축 FEM 해석값, 세로축 예측값, 두 축 같은 범위. 테두리 있는 큰 점 = FEM 폭 4 mm 미만의 작은 단면 ${nSmall}개 (최종 노트북 small_width_mm 기준). 점에 마우스를 올리면 케이스 · 위치 · 오차가 보입니다. 오차가 평균 0.1 % 수준이라 대부분 y = x 위에 겹치며, 가장 큰 차이는 D052 x = 10 mm입니다.`;
  }
  function renderXwise(models) {
    const col = n => TEST.columns.indexOf(n), rows = TEST.rows, box = $('#metric-charts');
    box.classList.add('xwise');
    const xs = SPLIT.eval_x_mm, by = new Map(xs.map(x => [keyX(x), []]));
    rows.forEach(r => by.get(keyX(r[1])).push(r));
    const mean = a => a.reduce((s, v) => s + v, 0) / a.length;
    const stat = (m, f) => xs.map(x => mean(by.get(keyX(x)).map(r => f(r, m))));
    const panels = [
      ['W MAE [mm]', (r, m) => Math.abs(r[col('W' + MCOL[m])] - r[col('W_raw')]), false],
      ['W 편향 [mm] (예측 − FEM)', (r, m) => r[col('W' + MCOL[m])] - r[col('W_raw')], true],
      ['D MAE [mm]', (r, m) => Math.abs(r[col('D' + MCOL[m])] - r[col('D_raw')]), false],
      ['A MAE [mm²]', (r, m) => Math.abs(r[col('A' + MCOL[m])] - r[col('A_raw')]), false],
      ['경계 RMSE [mm]', (r, m) => r[col('bnd_' + m)], false]];
    panels.forEach(([lab, f, signed], pi) => {
      const S = models.map(m => ({ m, v: stat(m, f) }));
      const vals = S.flatMap(s => s.v); let lo = signed ? Math.min(0, ...vals) : 0, hi = Math.max(...vals);
      const pad = 0.08 * (hi - lo || 1); hi += pad; if (signed) lo -= pad;
      const tk = niceTicks(lo, hi, 4); lo = Math.min(lo, tk[0]); hi = Math.max(hi, tk[tk.length - 1]);
      const svg = axisChart({ width: 1100, height: pi === panels.length - 1 ? 210 : 180, mt: 10, xlab: pi === panels.length - 1 ? '단면 위치 x [mm]' : '', ylab: lab, xmin: 0, xmax: 180, ymin: lo, ymax: hi,
        xticks: [0, 20, 40, 60, 80, 100, 120, 140, 160, 180], yticks: tk,
        draw: (svg, X, Y) => {
          for (const tx of SPLIT.train_x_mm) svg.append(svgEl('line', { x1: X(tx), x2: X(tx), y1: Y(hi), y2: Y(lo), stroke: '#9cc8ee', 'stroke-width': 0.8, class: 'trainx' }));
          if (signed) svg.append(svgEl('line', { x1: X(0), x2: X(180), y1: Y(0), y2: Y(0), stroke: '#555', 'stroke-width': 1 }));
          for (const s of S) {
            svg.append(svgEl('polyline', { points: xs.map((x, i) => `${X(x).toFixed(1)},${Y(s.v[i]).toFixed(1)}`).join(' '), fill: 'none', stroke: COLOR[s.m], 'stroke-width': 1.8, 'data-model': s.m }));
            xs.forEach((x, i) => { const c = svgEl('circle', { cx: X(x), cy: Y(s.v[i]), r: 3, fill: COLOR[s.m] }); c.append(svgEl('title', {}, `${NM2[s.m]} · x = ${keyX(x)} mm: ${s.v[i].toFixed(5)}`)); svg.append(c); });
          }
          if (pi === 0) models.forEach((m, i) => { svg.append(svgEl('line', { x1: 700 + i * 110, x2: 726 + i * 110, y1: 22, y2: 22, stroke: COLOR[m], 'stroke-width': 2 })); svg.append(svgEl('text', { x: 732 + i * 110, y: 26, 'font-size': 12, fill: '#142e31' }, NM2[m])); });
          if (pi === 0) { svg.append(svgEl('line', { x1: 920, x2: 946, y1: 22, y2: 22, stroke: '#9cc8ee', 'stroke-width': 2 })); svg.append(svgEl('text', { x: 952, y: 26, 'font-size': 12, fill: '#142e31' }, '학습 위치')); }
        } });
      const d = document.createElement('div'); d.className = 'chart wide'; d.dataset.panel = lab; d.append(svg); box.append(d);
    });
    $('#metric-note').textContent = '각 점 = 한 평가 위치(53개)에서 시험 10개 공정조건의 평균. 편향 = 예측 − FEM의 평균(부호 유지). 경계 RMSE = FEM 1703 K 경계를 2001점으로 재표본해 예측 곡선까지 잰 최근접 거리의 RMS (최종 GPR 노트북 boundary_errors와 같은 정의). 위치마다 조건이 10개뿐이므로 평균의 변동이 큽니다.';
  }

  // ------------------------------------------------------------------ 시작
  async function init() {
    try { await load(); } catch (e) { $('#loading').textContent = '데이터를 불러오지 못했습니다: ' + e.message + ' (로컬 파일로 직접 열면 브라우저가 fetch를 막습니다. README의 로컬 서버 실행 방법을 참고하세요.)'; return; }
    buildControls(); buildLoader();
    seg('#model-mode', 'mode', m => { state.mode = m; state.lockedRange = state.playing ? sweepRange(state.playing) : null; render(); });
    $('#show-fem').onchange = e => { state.showFem = e.target.checked; render(); };
    $('#show-cp').onchange = e => { state.showCp = e.target.checked; render(); };
    seg('#bottom-tabs', 'tab', t => { state.tab = t; $('#tab-data').hidden = t !== 'data'; $('#tab-eval').hidden = t !== 'eval'; });
    seg('#metric-tabs', 'metric', k => { state.metric = k; renderMetric(); });
    METRICS = computeMetrics(); window.__METRICS__ = METRICS;
    buildDataTab(); renderMetric(); render();
    $('#loading').hidden = true;
    document.body.dataset.ready = '1';
  }
  init();
})();
