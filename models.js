/* SS400 GMAW 용융부 단면 — 브라우저 추론 모듈 (GPR · ANN 공통)
 * GPR: 최종 joblib(gpr_pchip_gpc_model.joblib)에서 내보낸 파라미터로 원본 노트북의 추론 절차를 그대로 계산한다.
 *   입력 표준화 → 36개 학습 위치에서 5개 GPR(ConstantKernel × ARD Matérn 3/2 + WhiteKernel) 평균 예측
 *   → 출력 역표준화 → x 방향 PCHIP(extrapolate=False) → GPC 용융 판정(p ≥ 0.5) → 베지에 형상 검사 → W·D·A
 * ANN: SS400_ANN_GPR_CommonTargets/model.json과 기존 홈페이지 index.html의 추론 함수를 그대로 사용한다.
 * 이 파일은 브라우저와 Node(검증 스크립트) 양쪽에서 동작한다.
 */
(function (root) {
  'use strict';
  const PARAMS = ['d', 'y1', 'y2', 'z2', 'r'];
  const X_MIN = 10, X_MAX = 170, MIN_SIZE = 0.25, N_DENSE = 2001;

  // ---------------- PCHIP (scipy.interpolate.PchipInterpolator와 같은 기울기 규칙) ----------------
  function pchipSlopes(k, y) {
    const n = k.length, h = new Array(n - 1), m = new Array(n - 1), d = new Array(n);
    for (let i = 0; i < n - 1; i++) { h[i] = k[i + 1] - k[i]; m[i] = (y[i + 1] - y[i]) / h[i]; }
    const end = (a, b, u, v) => { const z = ((2 * u + v) * a - u * b) / (u + v); return z * a <= 0 ? 0 : (a * b < 0 && Math.abs(z) > 3 * Math.abs(a) ? 3 * a : z); };
    d[0] = end(m[0], m[1], h[0], h[1]);
    d[n - 1] = end(m[n - 2], m[n - 3], h[n - 2], h[n - 3]);
    for (let l = 1; l < n - 1; l++) {
      const a = m[l - 1], b = m[l], w1 = 2 * h[l] + h[l - 1], w2 = h[l] + 2 * h[l - 1];
      d[l] = a * b <= 0 ? 0 : (w1 + w2) / (w1 / a + w2 / b);
    }
    return { h, d };
  }
  function pchipEval(k, y, s, x) {
    const n = k.length;
    let i = k.findIndex(a => a > x) - 1; if (i < 0) i = n - 2;
    const h = s.h[i], t = (x - k[i]) / h, u = 1 - t;
    return u * u * (1 + 2 * t) * y[i] + t * t * (3 - 2 * t) * y[i + 1] + h * (t * u * u * s.d[i] - t * t * u * s.d[i + 1]);
  }

  // ---------------- 3차 베지에 · 형상 계산 ----------------
  function controlPoints(p) { const [d, y1, y2, z2, r] = p; return [[0, d], [y1, d], [y2, z2], [r, 0]]; }
  function bezierCurve(p, n = N_DENSE) {
    const [d, y1, y2, z2, r] = p, Y = new Float64Array(n), Z = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1), s = 1 - t, b0 = s * s * s, b1 = 3 * s * s * t, b2 = 3 * s * t * t, b3 = t * t * t;
      Y[i] = b1 * y1 + b2 * y2 + b3 * r;
      Z[i] = (b0 + b1) * d + b2 * z2;
    }
    return { y: Y, z: Z };
  }
  // 노트북 half_area: 경계 + (0,0)으로 닫은 다각형(신발끈 공식)
  function halfArea(Y, Z) {
    let s1 = 0, s2 = 0; const n = Y.length;
    const yy = i => (i < n ? Y[i] : 0), zz = i => (i < n ? Z[i] : 0);
    for (let i = 0; i <= n; i++) { const j = (i + 1) % (n + 1); s1 += yy(i) * zz(j); s2 += zz(i) * yy(j); }
    return 0.5 * Math.abs(s1 - s2);
  }
  function selfIntersects(Y, Z, stride) {
    const P = []; for (let i = 0; i < Y.length; i += stride) P.push([Y[i], Z[i]]);
    const o = (u, v, w) => (v[0] - u[0]) * (w[1] - u[1]) - (v[1] - u[1]) * (w[0] - u[0]);
    for (let i = 0; i < P.length - 1; i++) for (let j = i + 2; j < P.length - 1; j++) {
      const p = P[i], q = P[i + 1], r = P[j], s = P[j + 1];
      if (o(p, q, r) * o(p, q, s) < 0 && o(r, s, p) * o(r, s, q) < 0) return true;
    }
    return false;
  }
  function maxOf(a) { let m = -Infinity; for (const v of a) if (v > m) m = v; return m; }
  function minOf(a) { let m = Infinity; for (const v of a) if (v < m) m = v; return m; }

  // 노트북 shape_validity + curve_wda
  function gprShape(p) {
    if (p.length !== 5 || !p.every(Number.isFinite)) return { ok: false, reason: 'non_finite_params' };
    const [d, , , , r] = p;
    if (d <= MIN_SIZE) return { ok: false, reason: 'd<=min_size' };
    if (r <= MIN_SIZE) return { ok: false, reason: 'r<=min_size' };
    const C = bezierCurve(p), tol = 1e-6 * Math.max(1, d, r);
    if (minOf(C.y) < -tol) return { ok: false, reason: 'crosses_centerline(y<0)', curve: C };
    if (minOf(C.z) < -tol) return { ok: false, reason: 'above_top_surface(z<0)', curve: C };
    if (selfIntersects(C.y, C.z, 10)) return { ok: false, reason: 'self_intersection', curve: C };
    const ha = halfArea(C.y, C.z);
    if (ha <= 0) return { ok: false, reason: 'nonpositive_area', curve: C };
    return { ok: true, reason: '', curve: C, W: 2 * maxOf(C.y), D: maxOf(C.z), A: 2 * ha };
  }

  // ---------------- GPR ----------------
  function makeGPR(M, Lpacked) {
    const nT = M.X_train.length, TX = M.train_x_mm;
    const xs = M.x_scaler, std = (v, i) => (v - xs.mean[i]) / xs.scale[i];
    const Xtr = M.X_train;                         // 표준화된 학습 입력 (1583 × 3)
    const outs = PARAMS.map(o => M.gprs[o]);
    const cache = new Map();
    // 5개 GPR의 36개 학습 위치 예측 (I, v 고정) — x 재생 시 재사용
    function nodePredictions(I, v) {
      const key = I.toFixed(6) + '|' + v.toFixed(6);
      if (cache.has(key)) return cache.get(key);
      const Y = PARAMS.map(() => new Float64Array(TX.length));
      const u0 = std(I, 0), u1 = std(v, 1);
      for (let q = 0; q < TX.length; q++) {
        const u2 = std(TX[q], 2);
        for (let o = 0; o < 5; o++) {
          const g = outs[o], ls = g.length_scale, a = g.alpha, c = g.constant, s3 = Math.sqrt(3);
          const l0 = ls[0], l1 = ls[1], l2 = ls[2];
          let acc = 0, comp = 0;                     // 보상 합(Kahan): 큰 alpha_ 항의 상쇄 오차 감소
          for (let j = 0; j < nT; j++) {
            const x = Xtr[j], e0 = (u0 - x[0]) / l0, e1 = (u1 - x[1]) / l1, e2 = (u2 - x[2]) / l2;
            const r = s3 * Math.sqrt(e0 * e0 + e1 * e1 + e2 * e2);
            const term = (1 + r) * Math.exp(-r) * a[j] - comp, tmp = acc + term;
            comp = (tmp - acc) - term; acc = tmp;
          }
          const ys = M.y_scalers[PARAMS[o]];
          Y[o][q] = c * acc * ys.scale + ys.mean;   // normalize_y=False → 평균 0·표준편차 1, 외부 StandardScaler 역변환
        }
      }
      const res = { Y, slopes: Y.map(y => pchipSlopes(TX, y)) };
      if (cache.size > 400) cache.clear();
      cache.set(key, res);
      return res;
    }
    // GPC: sklearn _BinaryGaussianProcessClassifierLaplace.predict_proba
    const G = M.gpc;
    const LAMBDAS = [0.41, 0.4, 0.37, 0.44, 0.39], COEFS = [-1854.8214151, 3516.89893646, 221.29346712, 128.12323805, -2010.49422654];
    function erf(x) { // Abramowitz-Stegun 7.1.26보다 정밀한 수치근사(W. J. Cody 계열, 상대오차 < 1.2e-7)
      const t = 1 / (1 + 0.5 * Math.abs(x));
      const y = 1 - t * Math.exp(-x * x - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
      return x >= 0 ? y : -y;
    }
    function gpc(I, v, x) {
      if (!G) return { f: Infinity, p: 1, melt: true };
      const gs = G.scaler, u = [I, v, x].map((a, i) => (a - gs.mean[i]) / gs.scale[i]);
      const n = G.X_train.length, ls = G.length_scale, c = G.constant;
      const k = new Float64Array(n); let f = 0;
      for (let j = 0; j < n; j++) {
        const X = G.X_train[j]; let s = 0;
        for (let q = 0; q < 3; q++) { const e = (u[q] - X[q]) / ls[q]; s += e * e; }
        k[j] = c * Math.exp(-0.5 * s); f += k[j] * G.y_minus_pi[j];
      }
      let p = null;
      if (Lpacked) {                               // v = L⁻¹ (W_sr ⊙ k*)  (L: 하삼각, 행 우선 압축 저장)
        const vv = new Float64Array(n); let off = 0, vv2 = 0;
        for (let i = 0; i < n; i++) {
          let s = G.W_sr[i] * k[i];
          for (let j = 0; j < i; j++) s -= Lpacked[off + j] * vv[j];
          vv[i] = s / Lpacked[off + i]; off += i + 1; vv2 += vv[i] * vv[i];
        }
        const varf = c - vv2;
        if (varf > 0) {
          const alpha = 1 / (2 * varf); let sum = 0, cs = 0;
          for (let q = 0; q < 5; q++) {
            const gamma = LAMBDAS[q] * f;
            sum += COEFS[q] * Math.sqrt(Math.PI / alpha) * erf(gamma * Math.sqrt(alpha / (alpha + LAMBDAS[q] * LAMBDAS[q]))) / (2 * Math.sqrt(varf * 2 * Math.PI));
            cs += COEFS[q];
          }
          p = sum + 0.5 * cs;
        }
      }
      // 판정은 sklearn과 같이 p ≥ 0.5. L 파일을 읽지 못한 경우에만 잠재 평균 f* ≥ 0으로 판정 (p(f*=0) = 0.5)
      return { f, p, melt: p !== null ? p >= 0.5 : f >= 0 };
    }
    function predict(I, v, x) {
      if (!(x >= X_MIN - 1e-9 && x <= X_MAX + 1e-9)) return { model: 'GPR', status: 'out_of_range', reason: 'x가 10~170 mm 밖 (외삽하지 않음)' };
      const N = nodePredictions(I, v);
      // 학습 절점은 NPZ 격자값(170 → 169.99999999999997)이므로 10~170 mm 요청은 절점 범위로 맞춘다 (차이 < 1e-13 mm)
      const xq = Math.min(Math.max(x, TX[0]), TX[TX.length - 1]);
      const cp = N.Y.map((y, o) => pchipEval(TX, y, N.slopes[o], xq));
      const g = gpc(I, v, x);
      if (!g.melt) return { model: 'GPR', status: 'pred_no_melt', reason: 'GPC 무용융 판정', cp, gpc: g, W: 0, D: 0, A: 0 };
      const s = gprShape(cp);
      if (!s.ok) return { model: 'GPR', status: 'invalid_shape', reason: s.reason, cp, gpc: g, curve: s.curve };
      return { model: 'GPR', status: 'valid', reason: '', cp, gpc: g, curve: s.curve, W: s.W, D: s.D, A: s.A };
    }
    return { predict, nodePredictions, gpc };
  }

  // ---------------- ANN (기존 홈페이지 infer 함수 그대로) ----------------
  function makeANN(model) {
    function infer(I, v, x) {
      const k = model.knots, n = k.length;
      if (x < k[0] || x > k[n - 1]) throw Error('x outside training interval');
      const u = [I, v].map((a, i) => (a - model.xm[i]) / model.xs[i]);
      const ph = [1, ...u, ...model.centers.map(c => Math.exp(-((c[0] - u[0]) ** 2 + (c[1] - u[1]) ** 2) / (2 * model.sigma ** 2)))];
      const ys = model.weights.map(w => model.ym.map((mu, j) => mu + model.ys[j] * ph.reduce((sum, p, i) => sum + p * w[i][j], 0)));
      let i = k.findIndex(a => a > x) - 1; if (i < 0) i = n - 2;
      const h = k.slice(1).map((a, j) => a - k[j]), t = (x - k[i]) / h[i], s = 1 - t;
      const end = (a, b, u, v) => { const z = ((2 * u + v) * a - u * b) / (u + v); return z * a <= 0 ? 0 : (a * b < 0 && Math.abs(z) > 3 * Math.abs(a) ? 3 * a : z); };
      return model.ym.map((_, j) => {
        const m = h.map((a, l) => (ys[l + 1][j] - ys[l][j]) / a);
        function slope(l) {
          if (l === 0) return end(m[0], m[1], h[0], h[1]);
          if (l === n - 1) return end(m[n - 2], m[n - 3], h[n - 2], h[n - 3]);
          const a = m[l - 1], b = m[l], w1 = 2 * h[l] + h[l - 1], w2 = h[l] + 2 * h[l - 1];
          return a * b <= 0 ? 0 : (w1 + w2) / (w1 / a + w2 / b);
        }
        return s * s * (1 + 2 * t) * ys[i][j] + t * t * (3 - 2 * t) * ys[i + 1][j] + h[i] * (t * s * s * slope(i) - t * t * s * slope(i + 1));
      });
    }
    // CommonTargets train.py geom(): W·D·A와 유효성 규칙
    function geom(cp) {
      const C = bezierCurve(cp), y = C.y, z = C.z, n = y.length;
      let W = 0, D = -Infinity, A = 0, dyMin = Infinity, dzMax = -Infinity;
      for (let i = 0; i < n; i++) { W = Math.max(W, 2 * y[i]); D = Math.max(D, z[i]); }
      for (let i = 0; i < n - 1; i++) { const dy = y[i + 1] - y[i], dz = z[i + 1] - z[i]; A += dy * (z[i] + z[i + 1]); dyMin = Math.min(dyMin, dy); dzMax = Math.max(dzMax, dz); }
      const [d, y1, y2, z2, r] = cp, ymax = W / 2;
      const checks = [
        [cp.every(Number.isFinite), 'non_finite'], [dyMin >= -1e-9, 'y_not_monotone'], [dzMax <= 1e-9, 'z_not_monotone'],
        [d > 1e-9, 'd<=0'], [r > 1e-9, 'r<=0'], [ymax <= 40 + 1e-9, 'y>40mm'], [D <= 15.6 + 1e-9, 'z>15.6mm'],
        [minOf(y) >= -1e-9, 'y<0'], [minOf(z) >= -1e-9, 'z<0'], [Math.abs(y1) > 1e-6, 'y1=0'],
        [Math.hypot(r - y2, z2) > 1e-6, 'P2=P3'], [Math.abs(ymax - r) <= 1e-6, 'max_y≠r'], [Math.abs(D - d) <= 1e-6, 'max_z≠d']];
      const bad = checks.find(c => !c[0]);
      return { curve: C, W, D, A, valid: !bad, reason: bad ? bad[1] : '' };
    }
    function predict(I, v, x) {
      if (!(x >= model.knots[0] && x <= model.knots[model.knots.length - 1])) return { model: 'ANN', status: 'out_of_range', reason: 'x가 10~170 mm 밖' };
      const cp = infer(I, v, x), g = geom(cp);
      if (!g.valid) return { model: 'ANN', status: 'invalid_shape', reason: g.reason, cp, curve: g.curve, W: g.W, D: g.D, A: g.A };
      return { model: 'ANN', status: 'valid', reason: '', cp, curve: g.curve, W: g.W, D: g.D, A: g.A };
    }
    return { predict, infer, geom };
  }

  const api = { PARAMS, makeGPR, makeANN, bezierCurve, controlPoints, halfArea, pchipSlopes, pchipEval, gprShape };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.WeldModels = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
