/* JEBE demo stand: rendering and controls. */
(function () {
  'use strict';
  const { Sim } = window.JebeSim;
  const sim = new Sim(42);
  window.jebeSim = sim; // handy for debugging from the console

  const $ = (id) => document.getElementById(id);
  const ru = (x, d) => x.toFixed(d).replace('.', ',').replace('-', '−');
  const hex = (n, w) => n.toString(16).toUpperCase().padStart(w || 2, '0');
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const TYPICAL_BITS = 800;

  // ---------------- logs & toast ----------------
  function log(el, text, cls, onClick) {
    const p = document.createElement('p');
    p.textContent = text;
    p.className = (cls || '') + ' new';
    if (onClick) { p.classList.add('click'); p.title = 'Показать разбор пакета'; p.addEventListener('click', onClick); }
    el.appendChild(p);
    while (el.children.length > 6) el.removeChild(el.firstChild);
  }
  const logS = (t, c, f) => log($('logS'), t, c, f);
  const logR = (t, c, f) => log($('logR'), t, c, f);

  let toastTimer = null;
  let staleWarned = false;
  function toast(text, kind) {
    if (guideQuiet) return;
    const el = $('toast');
    el.textContent = text;
    el.className = 'toast on ' + (kind || '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.className = 'toast ' + (kind || ''); }, 3600);
  }

  // ---------------- geometry of the overlay ----------------
  const topo = $('topo');
  const overlay = $('overlay');
  let G = null;

  function rel(el) {
    const a = el.getBoundingClientRect(), b = topo.getBoundingClientRect();
    return { x: a.left - b.left, y: a.top - b.top, w: a.width, h: a.height };
  }

  function layout() {
    const tx = rel($('txBox')), rx = rel($('rxBox'));
    const nb = rel(document.querySelector('.noback'));
    const rm = rel(document.querySelector('.zone.it .machine-head'));
    const W = topo.clientWidth, H = topo.clientHeight;
    overlay.setAttribute('viewBox', `0 0 ${W} ${H}`);
    G = {
      x0: tx.x + tx.w, x1: rx.x, y: tx.y + tx.h / 2,
      nbY: nb.y + nb.h / 2, rxCx: rx.x + rx.w / 2, rxBottom: rx.y + rx.h,
      atk: { x: rm.x + rm.w * 0.35, y: rm.y + rm.h / 2 }
    };
    sizeCanvas($('scope'), 190 / 640);
    sizeCanvas($('trend'), 120 / 420);
    drawStatic();
  }

  function sizeCanvas(c, ratio) {
    const dpr = window.devicePixelRatio || 1;
    const w = c.clientWidth || c.width;
    c.width = Math.round(w * dpr);
    c.height = Math.round(w * ratio * dpr);
    c._w = w; c._h = w * ratio; c._dpr = dpr;
  }

  function drawStatic() {
    if (!G) return;
    const o = sim.optics();
    const lit = clamp(0.35 + 0.65 * (o.margin + 4) / 16, 0.12, 1);
    const { x0, x1, y } = G;
    let s = '';
    if (!sim.cut) {
      s += `<line x1="${x0}" y1="${y}" x2="${x1}" y2="${y}" stroke="#3fd0ff" stroke-opacity="${0.16 * lit}" stroke-width="14" stroke-linecap="round"/>`;
      s += `<line x1="${x0}" y1="${y}" x2="${x1}" y2="${y}" stroke="#3fd0ff" stroke-opacity="${0.35 + 0.4 * lit}" stroke-width="3.5"/>`;
    } else {
      const m = (x0 + x1) / 2;
      s += `<line x1="${x0}" y1="${y}" x2="${m - 16}" y2="${y}" stroke="#3fd0ff" stroke-opacity=".55" stroke-width="3.5"/>`;
      s += `<line x1="${m + 16}" y1="${y}" x2="${x1}" y2="${y}" stroke="#3a4c7c" stroke-width="3.5"/>`;
      s += `<path d="M${m - 16} ${y - 9} l6 6 -6 6 M${m + 16} ${y - 9} l-6 6 6 6" stroke="#ffb547" stroke-width="3" fill="none" stroke-linecap="round"/>`;
      s += `<rect x="${m - 40}" y="${y + 14}" width="80" height="24" rx="6" fill="#ffb547"/>`;
      s += `<text x="${m}" y="${y + 31}" text-anchor="middle" font-family="Onest,Arial" font-weight="800" font-size="14" fill="#0d1533">обрыв</text>`;
    }
    s += `<text x="${(x0 + x1) / 2}" y="${y - 16}" text-anchor="middle" font-family="JetBrains Mono,monospace" font-size="12" fill="#8fa0cc">одно волокно: только завод → офис</text>`;
    overlay.innerHTML = `<g id="ovStatic">${s}</g><g id="ovPulses"></g><g id="ovAtk"></g>`;
  }

  // ---------------- dynamic overlay ----------------
  function bitsOf(frame, n) {
    const out = [];
    for (let i = 0; i < n; i++) out.push((frame[i >> 3] >> (7 - (i & 7))) & 1);
    return out;
  }

  function drawPulses() {
    if (!G) return;
    const o = sim.optics();
    const lit = clamp(0.3 + 0.7 * (o.margin + 4) / 16, 0.15, 1);
    const { x0, x1, y } = G;
    let s = '';
    let txOn = false, rxOn = false, rxErr = false;
    for (const f of sim.inflight) {
      if (sim.t < f.t0) continue;
      const prog = (sim.t - f.t0) / (f.t1 - f.t0);
      let x, op = lit;
      if (f.dead) {
        const age = sim.t - (f.t0 + 0.5 * (f.t1 - f.t0));
        x = (x0 + x1) / 2 - 14;
        op = clamp(1 - age / 0.5, 0, 1) * lit;
        if (op <= 0) continue;
      } else if (f.arrived) {
        continue;
      } else {
        x = x0 + (x1 - x0) * clamp(prog, 0, 1);
      }
      if (prog < 0.1) txOn = true;
      if (prog > 0.9 && !f.dead) { rxOn = true; if (f.corrupt) rxErr = true; }
      const bad = f.corrupt && prog > 0.55;
      const col = bad ? '#ff8a3d' : '#bff1ff';
      const bits = bitsOf(f.pkt.frame, 8);
      for (let i = 0; i < bits.length; i++) {
        const bx = x - i * 10;
        if (bx < x0 + 2) break;
        const on = bits[i] === 1;
        s += `<circle cx="${bx.toFixed(1)}" cy="${y}" r="${on ? 5 : 2.4}" fill="${col}" fill-opacity="${(on ? 1 : 0.35) * op}"/>`;
      }
      s += `<circle cx="${x.toFixed(1)}" cy="${y}" r="14" fill="${bad ? '#ff8a3d' : '#3fd0ff'}" fill-opacity="${0.28 * op}"/>`;
      if (f.copy > 0) s += `<text x="${x.toFixed(1)}" y="${y + 24}" text-anchor="middle" font-family="JetBrains Mono,monospace" font-size="11" fill="#8fa0cc" fill-opacity="${op}">копия</text>`;
    }
    $('ovPulses').innerHTML = s;
    $('txLed').classList.toggle('on', txOn && sim.running);
    $('rxLed').classList.toggle('on', rxOn && !rxErr);
    $('rxLed').classList.toggle('err', rxErr);

    // attack packets: from the hacked office towards the plant, ending where the reverse fiber would be
    let a = '';
    const A = G.atk, B = { x: G.rxCx, y: G.nbY }, C = { x: G.rxCx - 86, y: G.nbY };
    const L1 = Math.hypot(B.x - A.x, B.y - A.y), L2 = B.x - C.x;
    for (const p of sim.attacks) {
      if (sim.t < p.t0) continue;
      const k = clamp((sim.t - p.t0) / (p.t1 - p.t0), 0, 1);
      const d = k * (L1 + L2);
      let px, py;
      if (d < L1) { px = A.x + (B.x - A.x) * d / L1; py = A.y + (B.y - A.y) * d / L1; }
      else { px = B.x - (d - L1); py = B.y; }
      if (!p.done) {
        a += `<g><rect x="${px - 24}" y="${py - 12}" width="48" height="24" rx="7" fill="#ff4d5e"/>` +
             `<text x="${px}" y="${py + 5}" text-anchor="middle" font-family="JetBrains Mono,monospace" font-weight="700" font-size="12" fill="#fff">${p.k}</text></g>`;
      } else {
        const age = sim.t - p.t1;
        const op = clamp(1 - age / 1.5, 0, 1);
        a += `<g opacity="${op}"><circle cx="${C.x}" cy="${C.y}" r="${14 + age * 10}" fill="none" stroke="#ff4d5e" stroke-width="2"/>` +
             `<path d="M${C.x - 8} ${C.y - 8} l16 16 M${C.x + 8} ${C.y - 8} l-16 16" stroke="#ff4d5e" stroke-width="4" stroke-linecap="round"/></g>`;
      }
    }
    $('ovAtk').innerHTML = a;
  }

  // ---------------- oscilloscope ----------------
  function gauss(seed) {
    // deterministic normal sample from an integer seed
    let x = Math.sin(seed * 12.9898) * 43758.5453; const u1 = x - Math.floor(x);
    x = Math.sin(seed * 78.233) * 12543.123; const u2 = x - Math.floor(x);
    return Math.sqrt(-2 * Math.log(u1 + 1e-9)) * Math.cos(2 * Math.PI * u2);
  }

  let scopeFrame = null;
  function pickScopeFrame() {
    const cand = sim.inflight.filter((f) => !f.dead && sim.t >= f.t0);
    if (sim.stepping) {
      const st = cand.find((f) => f.pkt.seq === sim.stepping);
      if (st) return st;
    }
    // the pulse closest to the receiver, so the RX trace is mostly drawn
    if (cand.length) return cand.reduce((a, f) => (f.t0 < a.t0 ? f : a));
    return scopeFrame;
  }

  function drawScope() {
    const c = $('scope'); const ctx = c.getContext('2d');
    const W = c._w, H = c._h, dpr = c._dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const N = 48, padL = 34, padR = 8;
    const bw = (W - padL - padR) / N;
    const txTop = H * 0.08, txBot = H * 0.36, rxTop = H * 0.47, rxBot = H * 0.8, bitY = H * 0.95;
    ctx.font = `${Math.max(10, H * 0.065)}px JetBrains Mono, monospace`;
    ctx.fillStyle = '#6f7fae';
    ctx.fillText('TX', 4, (txTop + txBot) / 2 + 4);
    ctx.fillText('RX', 4, (rxTop + rxBot) / 2 + 4);
    // grid
    ctx.strokeStyle = 'rgba(143,160,204,.12)'; ctx.lineWidth = 1;
    for (let i = 0; i <= N; i += 8) { const x = padL + i * bw; ctx.beginPath(); ctx.moveTo(x, txTop - 4); ctx.lineTo(x, rxBot + 4); ctx.stroke(); }

    const f = pickScopeFrame();
    scopeFrame = f;
    if (!f) {
      ctx.fillStyle = '#6f7fae';
      ctx.fillText('нажмите «Пуск» или «Один пакет»', padL, H * 0.6);
      $('scopeSeq').textContent = 'пакет: нет';
      return;
    }
    $('scopeSeq').textContent = `пакет #${f.pkt.seq}${f.copy ? ' (копия)' : ''}`;
    const bits = bitsOf(f.pkt.frame, N);
    const prog = f.arrived ? 1 : clamp((sim.t - f.t0) / (f.t1 - f.t0), 0, 1);
    const shown = Math.ceil(N * clamp(prog * 1.15, 0, 1));
    const o = sim.optics();
    // received amplitude follows optical power; noise follows the Q factor
    const A = clamp(0.18 + 0.82 * (o.rxDbm + 30) / 25, 0.1, 1);
    const thr = 0.5;
    const sigma = clamp(0.5 / Math.max(o.q, 0.6), 0.01, 0.42);

    // TX trace
    ctx.strokeStyle = '#3fd0ff'; ctx.lineWidth = 2; ctx.beginPath();
    for (let i = 0; i < N; i++) {
      const yv = bits[i] ? txTop : txBot;
      const x = padL + i * bw;
      if (i === 0) ctx.moveTo(x, yv); else ctx.lineTo(x, yv);
      ctx.lineTo(x + bw, yv);
    }
    ctx.stroke();
    // RX threshold
    const ry = (v) => rxBot - (rxBot - rxTop) * v;
    ctx.setLineDash([4, 4]); ctx.strokeStyle = '#6f7fae'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(padL, ry(thr * A)); ctx.lineTo(W - padR, ry(thr * A)); ctx.stroke(); ctx.setLineDash([]);
    // RX trace
    ctx.strokeStyle = '#9fb2ff'; ctx.lineWidth = 1.6; ctx.beginPath();
    const dec = [];
    for (let i = 0; i < shown; i++) {
      let v = bits[i] ? A : A * 0.06;
      v += gauss(f.noiseSeed + i * 7.31) * sigma * A;
      const flip = f.flips.includes(i);
      if (flip) v = bits[i] ? A * (thr - 0.12) : A * (thr + 0.12);
      else if (bits[i] && v < A * (thr + 0.05)) v = A * (thr + 0.05);
      else if (!bits[i] && v > A * (thr - 0.05)) v = A * (thr - 0.05);
      v = clamp(v, -0.05, 1.05);
      dec.push(v > A * thr ? 1 : 0);
      const x = padL + i * bw + bw / 2;
      if (i === 0) ctx.moveTo(x, ry(v)); else ctx.lineTo(x, ry(v));
    }
    ctx.stroke();
    // decoded bits
    ctx.textAlign = 'center';
    for (let i = 0; i < shown; i++) {
      const err = dec[i] !== bits[i];
      const x = padL + i * bw + bw / 2;
      if (err) { ctx.fillStyle = 'rgba(255,138,61,.9)'; ctx.fillRect(x - bw / 2 + 1, rxTop - 4, bw - 2, rxBot - rxTop + 8); }
      ctx.fillStyle = err ? '#ff8a3d' : '#8fa0cc';
      ctx.fillText(String(dec[i]), x, bitY);
    }
    ctx.textAlign = 'left';
  }

  // ---------------- office trend ----------------
  function drawTrend() {
    const c = $('trend'); const ctx = c.getContext('2d');
    const W = c._w, H = c._h, dpr = c._dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const span = 30, tEnd = Math.max(sim.t, span), tStart = tEnd - span;
    const lo = 90, hi = 210;
    const X = (t) => 4 + (W - 8) * (t - tStart) / span;
    const Y = (v) => H - 14 - (H - 24) * (clamp(v, lo, hi) - lo) / (hi - lo);
    ctx.strokeStyle = '#e2e8f5'; ctx.lineWidth = 1;
    [100, 150, 200].forEach((v) => { ctx.beginPath(); ctx.moveTo(0, Y(v)); ctx.lineTo(W, Y(v)); ctx.stroke(); });
    ctx.fillStyle = '#8a94b3'; ctx.font = '10px JetBrains Mono, monospace';
    [100, 200].forEach((v) => ctx.fillText(String(v), 4, Y(v) - 3));
    ctx.fillText('последние 30 с', W - 92, H - 3);
    const pts = sim.history.filter((p) => p.t >= tStart);
    ctx.strokeStyle = '#2f5bff'; ctx.lineWidth = 2; ctx.beginPath();
    let prev = null;
    for (const p of pts) {
      if (prev && p.seq !== prev.seq + 1) {
        ctx.stroke();
        ctx.fillStyle = 'rgba(255,77,94,.12)';
        ctx.fillRect(X(prev.t), 4, X(p.t) - X(prev.t), H - 18);
        ctx.beginPath(); ctx.moveTo(X(p.t), Y(p.mw));
      } else if (!prev) ctx.moveTo(X(p.t), Y(p.mw));
      else ctx.lineTo(X(p.t), Y(p.mw));
      prev = p;
    }
    ctx.stroke();
    if (prev && sim.t - prev.t > 2.5) {
      ctx.fillStyle = 'rgba(255,77,94,.12)';
      ctx.fillRect(X(prev.t), 4, X(sim.t) - X(prev.t), H - 18);
    }
  }

  // ---------------- numbers ----------------
  function setText(id, v) { const el = $(id); if (el.textContent !== String(v)) el.textContent = v; }

  function updateOptics() {
    const o = sim.optics();
    const fer = sim.frameErrorProb(TYPICAL_BITS);
    setText('kmVal', `${ru(sim.km, sim.km < 10 ? 1 : 0)} км`);
    const mEl = $('margin');
    mEl.textContent = `${o.margin >= 0 ? '+' : ''}${ru(o.margin, 1)} дБ`;
    mEl.className = o.margin > 3 ? 'good' : o.margin > 0 ? 'warnc' : 'badc';
    const fEl = $('fer');
    fEl.textContent = fer < 0.001 ? '0%' : fer > 0.995 ? '100%' : `${ru(fer * 100, fer < 0.1 ? 1 : 0)}%`;
    fEl.className = fer < 0.001 ? 'good' : fer < 0.2 ? 'warnc' : 'badc';
    const fill = $('pbFill');
    fill.style.width = `${clamp((o.rxDbm + 30) / 25, 0, 1) * 100}%`;
    fill.style.background = o.margin > 3 ? 'var(--green)' : o.margin > 0 ? 'var(--amber)' : 'var(--red)';
    const st = $('linkState');
    if (sim.cut) { st.textContent = 'обрыв'; st.className = 'trust bad'; }
    else if (fer > 0.2) { st.textContent = 'света мало: много ошибок'; st.className = 'trust bad'; }
    else if (fer > 0.001) { st.textContent = 'свет слабый: есть ошибки'; st.className = 'trust warn'; }
    else { st.textContent = 'свет идёт'; st.className = 'trust mid'; }
    drawStatic();
    updateStatus();
  }

  function updateStatus() {
    $('liveDot').classList.toggle('on', sim.running);
    document.querySelectorAll('#repSeg button').forEach((b) => b.classList.toggle('on', +b.dataset.rep === sim.repeat));
    const cb = $('btnCut');
    cb.textContent = sim.cut ? 'Восстановить волокно' : 'Обрезать волокно';
    cb.classList.toggle('cut-on', sim.cut);
    $('fiberSlot').title = sim.cut ? 'Нажмите, чтобы восстановить волокно' : 'Нажмите, чтобы обрезать волокно';
    $('hacked').classList.toggle('on', sim.hacked);
  }

  function updateCounters() {
    const s = sim.stats;
    setText('sSent', s.sent); setText('sBack', s.back);
    setText('rOk', s.ok); setText('rLost', s.lost); setText('rCrc', s.crc);
    $('rLost').className = s.lost ? 'badc' : '';
    $('rCrc').className = s.crc ? 'warnc' : '';
  }

  function updateLive() {
    const p = sim.plant;
    setText('ot-mw', Math.round(p.mw));
    setText('ot-rpm', Math.round(p.rpm));
    setText('ot-steam', Math.round(p.steam));
    setText('ot-p', ru(p.p, 1));
    const age = $('age');
    if (sim.lastRx === null) { age.textContent = 'нет данных'; age.classList.add('stale'); }
    else {
      const d = sim.t - sim.lastRx;
      if (d > 2.5) {
        age.textContent = `нет данных ${Math.floor(d)} с`; age.classList.add('stale');
        if (!staleWarned && d > 3) { staleWarned = true; logR('! 3 с без данных: проверьте линию', 'warn'); }
      } else staleWarned = false;
      if (d <= 2.5) { age.textContent = `обновлено ${ru(d, 1)} с назад`; age.classList.remove('stale'); }
    }
    if (sim.lastVals) {
      setText('it-rpm', sim.lastVals.rpm);
      setText('it-mw', sim.lastVals.mw);
    }
    const stale = sim.lastRx !== null && sim.t - sim.lastRx > 2.5;
    $('it-rpm').style.color = stale ? '#9aa3b5' : '';
    $('it-mw').style.color = stale ? '#9aa3b5' : '';
  }

  // ---------------- inspector ----------------
  function renderInspector(pkt, f) {
    $('inspSeq').textContent = `#${pkt.seq}`;
    const v = pkt.payload;
    const bytes = Array.from(pkt.frame.slice(0, 24)).map((b) => hex(b)).join(' ');
    const bits = bitsOf(pkt.frame, 32);
    let bitHtml = '';
    bits.forEach((b, i) => { if (i === 16) bitHtml += '<i class="br"></i>'; else if (i && i % 8 === 0) bitHtml += '<i class="gap"></i>'; bitHtml += `<i class="${b ? 'one' : ''}" title="${b}"></i>`; });
    const head = pkt.json.slice(0, 4).split('').map((ch) => `«${ch}»`).join(' ');
    $('insp').className = '';
    $('insp').innerHTML =
      `<table class="insp-table"><tbody>
        <tr><td>Номер</td><td>${v.seq}</td></tr>
        <tr><td>Время</td><td>${v.ts}</td></tr>
        <tr><td>Источник</td><td>${v.src}</td></tr>
        <tr><td>Данные</td><td>мощность ${v.mw} МВт, обороты ${v.rpm}, пар ${v.steam} °C, давление ${v.p} МПа</td></tr>
        <tr><td>Размер</td><td>${pkt.size} байт = ${pkt.bits} бит</td></tr>
        <tr><td>Контрольная сумма</td><td>CRC32 ${hex(pkt.crc, 8)}</td></tr>
      </tbody></table>
      <div class="insp-sub">Байты, первые 24 из ${pkt.size}</div>
      <div class="hex">${bytes} …</div>
      <div class="insp-sub">Биты → вспышки лазера, первые 32 (символы ${head})</div>
      <div class="bits">${bitHtml}</div>
      <div class="bits-cap">Вспышка: 1, темно: 0. Receiver заново считает CRC: если испорчен хоть один бит, пакет отбрасывается и виден пропуск номера.</div>` +
      (f && f.corrupt ? '<div class="bits-cap" style="color:#d6283b;font-weight:700">Эта копия пришла битой: CRC не сошлась.</div>' : '');
  }

  // ---------------- sim events ----------------
  sim.on('send', ({ pkt, copies }) => {
    const rep = copies.length > 1 ? ` ×${copies.length}` : '';
    logS(`→ #${pkt.seq} отправлен  ${pkt.payload.mw} МВт${rep}`, 'info', () => renderInspector(pkt));
    if (sim.stepping === pkt.seq) renderInspector(pkt, copies[0]);
    updateCounters();
  });

  sim.on('rx', (e) => {
    if (watching) {
      if (e.kind === 'ok') { const v = e.f.pkt.payload; tprint(`#${v.seq}  ${v.mw} МВт  ${v.rpm} об/мин  ${ru(v.steam, 1)} °C`, 'o'); }
      else if (e.kind === 'crc') tprint(`#${e.f.pkt.seq}  битый, отброшен`, 'e');
      else if (e.kind === 'lost') tprint(`#${e.seq}  не пришёл`, 'e');
    }
    if (e.kind === 'ok') logR(`✓ #${e.f.pkt.seq} принят  ${e.f.pkt.payload.mw} МВт`, 'ok', () => renderInspector(e.f.pkt, e.f));
    else if (e.kind === 'dup') logR(`↺ #${e.f.pkt.seq} лишняя копия, отброшена`, 'dim');
    else if (e.kind === 'crc') logR(`⚠ #${e.f.pkt.seq} битый, отброшен`, 'warn', () => renderInspector(e.f.pkt, e.f));
    else if (e.kind === 'lost') logR(`✕ #${e.seq} не пришёл: пропуск в номерах`, 'err');
    updateCounters();
  });

  sim.on('cut', ({ on }) => {
    if (on) {
      toast('Волокно перерезано: офис не получает данные, а турбина работает. Sender об обрыве не знает: обратной связи нет', 'warn');
    } else {
      toast('Волокно восстановлено: Receiver посчитает, сколько пакетов пропало', 'good');
    }
    updateOptics();
  });

  sim.on('attackStart', () => {
    logR('! атакующий в офисе: шлёт команды на завод', 'err');
    updateStatus();
  });
  sim.on('attackBlocked', ({ a }) => {
    logR(`✕ ${a.txt}: пути назад нет`, 'err');
    if (a.term) tprint(`${a.txt}: нет ответа`, 'e');
    const b = document.querySelector('.mstats .back');
    b.classList.remove('flash'); void b.offsetWidth; b.classList.add('flash');
  });
  sim.on('attackDone', ({ n }) => {
    logS(`← со стороны офиса пришло: 0 пакетов`, 'ok');
    toast(`Атака остановлена: ${n} ${n === 1 ? 'команда отправлена' : n < 5 ? 'команды отправлены' : 'команд отправлено'}, на завод пришло 0`, 'good');
    if (hackSent) { tprint(`итог: отправлено ${hackSent}, дошло до завода 0. Обратного волокна нет`, 'o'); hackSent = 0; }

  });
  sim.on('stepDone', () => { updateStatus(); });
  sim.on('state', () => updateStatus());
  sim.on('load', () => { $('load').value = sim.load; setText('loadVal', `${sim.load} МВт`); });
  sim.on('optics', () => updateOptics());
  sim.on('reset', () => {
    ['logS', 'logR'].forEach((id) => { $(id).innerHTML = ''; });
    scopeFrame = null;
  });

  // ---------------- controls ----------------
  function run(on) { sim.setRunning(on === undefined ? !sim.running : on); }
  function stepOnce() { const pkt = sim.stepOnce(); return pkt; }
  function setKm(km) { sim.setKm(km); $('km').value = sim.km; }
  function setLoad(mw) { sim.setLoad(mw); if (!sim.running) run(true); }
  function setRepeat(n) { sim.setRepeat(n); if (n > 1) toast(`Каждый пакет уходит ${n} раза: лишние копии Receiver отбросит`, 'good'); if (!sim.running) run(true); }
  function cut(on) { sim.setCut(on === undefined ? !sim.cut : on); }
  function attack(list) { sim.attack(list); }
  function reset() {
    sim.reset();
    staleWarned = false;
    sim.setLoad(sim.load);
    $('km').value = sim.km; $('dirty').checked = false; $('bend').checked = false;
    $('insp').className = 'insp-empty';
    $('insp').textContent = 'Нажмите на строку в журнале Sender или Receiver: здесь появится, из чего состоит пакет.';
    $('inspSeq').textContent = '';
    hackSent = 0; watching = false; setRole('op');
    clearGuideTimers(); guidePos = -1; guideQuiet = false; renderGuide();
    greet();
    updateOptics(); updateCounters(); updateStatus();
  }

  $('btnReset').addEventListener('click', () => reset());
  $('btnAttack').addEventListener('click', () => attack());
  $('btnCut').addEventListener('click', () => cut());
  $('btnFull').addEventListener('click', () => {
    const st = $('stand');
    if (document.fullscreenElement) document.exitFullscreen(); else if (st.requestFullscreen) st.requestFullscreen();
  });
  document.querySelectorAll('#repSeg button').forEach((b) => b.addEventListener('click', () => { setRepeat(+b.dataset.rep); }));
  $('load').addEventListener('input', (e) => setLoad(+e.target.value));
  $('fiberSlot').addEventListener('click', () => cut());
  $('km').addEventListener('input', (e) => { sim.setKm(+e.target.value); });
  $('dirty').addEventListener('change', (e) => sim.setDirty(e.target.checked));
  $('bend').addEventListener('change', (e) => sim.setBend(e.target.checked));
  document.addEventListener('keydown', (e) => {
    if (e.code === 'Space' && !/INPUT|TEXTAREA|BUTTON/.test(document.activeElement.tagName)) { e.preventDefault(); run(); }
  });

  // ---------------- guided tour: one button moves the stand forward ----------------
  // every step sets the whole state it needs, so clicking fast never leaves the stand half-configured
  function scene(o) {
    sim.stepping = null;
    sim.attacks = []; sim.hacked = false; hackSent = 0;
    setKm(o.km || 2);
    sim.setDirty(false); $('dirty').checked = false;
    sim.setBend(false); $('bend').checked = false;
    sim.setRepeat(o.repeat || 1);
    if (sim.cut !== !!o.cut) sim.setCut(!!o.cut);
    run(true);
  }
  const GUIDE = [
    { t: 'Передача идёт', p: 'Турбина раз в секунду отправляет показания. Свет идёт только слева направо, с завода в офис.', spot: '.optic', go: () => scene({}) },
    { t: 'Один пакет, медленно', p: 'Показания превращаются в биты, а биты во вспышки лазера: 1 это свет, 0 это темно.', spot: '.scope', go: () => { scene({}); stepOnce(); } },
    { t: 'Света мало', p: 'Волокно стало длиннее, 49 км. Свет слабеет, часть пакетов приходит битой, и офис их отбрасывает.', spot: '.budget',
      go: () => { scene({ km: sim.km }); slideKm(49, 1200); }, again: () => { scene({}); later(500, () => slideKm(49, 1600)); } },
    { t: 'Каждый пакет дважды', p: 'Переспросить завод нельзя, поэтому пакет отправляют с запасом. Потерь почти нет.', spot: '.rep',
      go: () => scene({ km: 49, repeat: 2 }), again: () => { scene({ km: 49 }); later(1500, () => scene({ km: 49, repeat: 2 })); } },
    { t: 'Атака из офиса', p: 'Офис взломан и шлёт команды на завод. Все обрываются: обратного волокна нет, на завод пришло 0.', spot: '.noback', go: () => { scene({}); attack(); } },
    { t: 'Волокно обрезано', p: 'Офис больше не получает данные, а турбина работает как прежде.', spot: '.optic',
      go: () => scene({ cut: true }), again: () => { scene({}); later(1000, () => scene({ cut: true })); } },
    { t: 'Волокно восстановлено', p: 'Данные снова идут. По номерам пакетов офис точно знает, сколько пропало.', spot: '.zone.it .mstats',
      go: () => scene({}), again: () => { scene({ cut: true }); later(2600, () => scene({})); } }
  ];
  let guidePos = -1;      // -1: tour not started
  let guideQuiet = false; // the tour explains each step itself, so pop-ups stay hidden
  let guideTimers = [];   // delayed parts of a step; dropped when the viewer moves on
  let kmAnim = 0;
  function later(ms, f) { guideTimers.push(setTimeout(f, ms)); }
  function clearGuideTimers() {
    guideTimers.forEach(clearTimeout); guideTimers = [];
    if (kmAnim) cancelAnimationFrame(kmAnim);
    kmAnim = 0;
  }
  // the fiber gets longer smoothly, so the light fades in front of the viewer
  function slideKm(to, ms) {
    const from = sim.km, t0 = performance.now();
    if (Math.abs(to - from) < 0.05) { setKm(to); return; }
    const tick = (now) => {
      const k = Math.min(1, (now - t0) / ms);
      const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      setKm(from + (to - from) * e);
      kmAnim = k < 1 ? requestAnimationFrame(tick) : 0;
    };
    kmAnim = requestAnimationFrame(tick);
  }

  function renderGuide() {
    const s = GUIDE[guidePos];
    setText('gTitle', s ? `${guidePos + 1}. ${s.t}` : 'Как это работает');
    setText('gText', s ? s.p : `Нажимайте одну кнопку: стенд сам проведёт вас по ${GUIDE.length} шагам.`);
    setText('btnNext', !s ? 'Начать' : guidePos === GUIDE.length - 1 ? 'Сначала' : 'Дальше →');
    $('btnBack').classList.toggle('off', guidePos < 1);
    $('btnAgain').classList.toggle('off', guidePos < 0);
    $('gDots').innerHTML = GUIDE.map((_, i) => `<i class="${i <= guidePos ? 'on' : ''}"></i>`).join('');
    document.querySelectorAll('.spot').forEach((el) => el.classList.remove('spot'));
    if (s) document.querySelector(s.spot).classList.add('spot');
  }
  function guideNext() {
    if (guidePos === GUIDE.length - 1) reset(); else guideGo(guidePos + 1);
  }
  function guideBack() { if (guidePos > 0) guideGo(guidePos - 1); }
  function guideGo(pos) {
    clearGuideTimers();
    guidePos = pos;
    guideQuiet = true;
    $('toast').className = 'toast';
    GUIDE[guidePos].go();
    renderGuide();
    const box = document.querySelector('.spot').getBoundingClientRect();
    const top = $('guide').getBoundingClientRect().bottom;
    if (box.top < top || box.bottom > window.innerHeight) document.querySelector('.spot').scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  // the same step once more, from its starting state, with a soft blink so the eye knows where to look
  function guideAgain() {
    if (guidePos < 0) return;
    clearGuideTimers();
    guideQuiet = true;
    $('toast').className = 'toast';
    const s = GUIDE[guidePos];
    [document.querySelector(s.spot), $('gText')].forEach((el) => { el.classList.remove('again'); void el.offsetWidth; el.classList.add('again'); });
    later(250, () => (s.again || s.go)());
  }
  $('btnNext').addEventListener('click', guideNext);
  $('btnBack').addEventListener('click', guideBack);
  $('btnAgain').addEventListener('click', guideAgain);
  document.addEventListener('keydown', (e) => {
    if (!/^(ArrowRight|ArrowLeft|KeyR)$/.test(e.code) || /INPUT|TEXTAREA/.test(document.activeElement.tagName)) return;
    if (e.code === 'KeyR' && (e.ctrlKey || e.metaKey || e.altKey)) return; // keep Ctrl+R for reloading the page
    e.preventDefault();
    if (e.code === 'ArrowRight') guideNext(); else if (e.code === 'ArrowLeft') guideBack(); else guideAgain();
  });
  // touching any other control brings the pop-ups back
  document.addEventListener('click', (e) => { if (e.target.closest('button,input') && !e.target.closest('#btnNext,#btnBack,#btnAgain')) guideQuiet = false; }, true);

  // ---------------- terminal ----------------
  const out = $('termOut');
  let role = 'op';        // whose terminal: 'op' plant operator, 'hack' attacker in the office
  let watching = false;   // print every received packet
  let hackSent = 0;       // attacker packets still waiting for the summary line
  function tprint(text, cls) {
    const span = document.createElement('div');
    if (cls) span.className = cls;
    span.textContent = text;
    out.appendChild(span);
    while (out.children.length > 200) out.removeChild(out.firstChild);
    out.scrollTop = out.scrollHeight;
  }
  function termEcho(cmd) { tprint((role === 'hack' ? 'офис$ ' : 'завод$ ') + cmd, 'c'); }
  const HELP = [
    'watch               пакеты в прямом эфире, ещё раз: стоп',
    'packet <номер>      что внутри пакета',
    'hack                сесть за терминал взломщика',
    'start / pause       пуск и пауза передачи',
    'step                один пакет медленно, с разбором',
    'load <МВт>          нагрузка турбины, 100..200',
    'fiber <км>          длина волокна, 0.1..60',
    'dirty on|off        грязный разъём (+3 дБ)',
    'bend on|off         перегиб волокна (+6 дБ)',
    'repeat <1..3>       сколько раз отправлять пакет',
    'attack              атака из офиса на завод',
    'cut / restore       обрезать и восстановить волокно',
    'speed <0.25..2>     скорость модели',
    'status              состояние линии и счётчики',
    'reset / clear       сброс стенда / очистить терминал'
  ].join('\n');

  const HACK_HELP = [
    'Вы взломали офис. Попробуйте достать до завода:',
    'scan                найти устройства завода',
    'ping                проверить связь с Sender',
    'stop                команда «остановить турбину»',
    'load <МВт>          подменить нагрузку турбины',
    'attack              всё сразу',
    'listen              читать данные, которые пришли в офис',
    'exit                вернуться к оператору завода'
  ].join('\n');
  const CHIPS = {
    op: ['watch', 'load 120', 'fiber 49', 'repeat 2', 'cut', 'restore', 'status', 'help'],
    hack: ['scan', 'ping', 'stop', 'load 0', 'listen', 'attack', 'exit']
  };
  const WORDS = {
    op: ['watch', 'packet', 'hack', 'start', 'pause', 'step', 'load', 'fiber', 'dirty', 'bend', 'repeat', 'attack', 'cut', 'restore', 'speed', 'status', 'reset', 'clear', 'help'],
    hack: ['scan', 'ping', 'stop', 'load', 'attack', 'listen', 'exit', 'clear', 'help']
  };

  function setRole(r) {
    role = r;
    $('prompt').textContent = r === 'hack' ? 'офис$' : 'завод$';
    document.querySelector('.term').classList.toggle('hack', r === 'hack');
    document.querySelectorAll('#roleSeg button').forEach((b) => b.classList.toggle('on', b.dataset.role === r));
    $('chips').innerHTML = '';
    CHIPS[r].forEach((c) => {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = c;
      b.addEventListener('click', () => exec(c));
      $('chips').appendChild(b);
    });
  }
  function switchRole(r) {
    if (r === role) return;
    watching = false;
    setRole(r);
    tprint(r === 'hack' ? HACK_HELP : 'Вы снова оператор завода. Введите help.', r === 'hack' ? 'e' : 'o');
  }

  // the attacker's packets really fly on the stand and stop where the reverse fiber would be
  function hackSend(list) { hackSent += list.length; attack(list); }
  function toggleWatch() {
    watching = !watching;
    if (watching && !sim.running) run(true);
    tprint(watching ? 'показываю принятые пакеты, та же команда остановит' : 'показ пакетов остановлен', 'o');
  }

  function execHack(cmd, arg) {
    switch (cmd) {
      case 'help': case '?': tprint(HACK_HELP); break;
      case 'scan':
        tprint('ищу 10.10.0.1, 10.10.0.2, 10.10.0.3…');
        hackSend([1, 2, 3].map((n) => ({ k: 'ARP', txt: `кто такой 10.10.0.${n}` }))); break;
      case 'ping': hackSend([1, 2, 3].map((n) => ({ k: 'ping', txt: `ping ${n} → 10.10.0.2` }))); break;
      case 'stop': case 'стоп': hackSend([{ k: 'STOP', txt: 'остановить турбину' }]); break;
      case 'load': {
        const mw = parseFloat(String(arg).replace(',', '.'));
        if (!(mw >= 0)) { tprint('нужно число: load 0', 'e'); break; }
        hackSend([{ k: 'LOAD', txt: `нагрузка ${mw} МВт` }]); break;
      }
      case 'attack': case 'атака': hackSend([{ k: 'ARP', txt: 'кто такой 10.10.0.2' }, { k: 'ping', txt: 'ping 10.10.0.2' }, { k: 'STOP', txt: 'остановить турбину' }, { k: 'LOAD', txt: 'нагрузка 0 МВт' }]); break;
      case 'listen': case 'watch': toggleWatch(); if (watching) tprint('данные в офисе читать можно, а изменить что-то на заводе нельзя'); break;
      case 'exit': switchRole('op'); break;
      case 'clear': out.innerHTML = ''; break;
      default:
        if (WORDS.op.includes(cmd)) tprint(`${cmd}: нет доступа, это команда завода, а вы в офисе`, 'e');
        else tprint(`неизвестная команда: ${cmd}. Введите help`, 'e');
    }
  }

  const history = [];
  let histPos = 0;
  $('termInput').addEventListener('keydown', (e) => {
    const inp = e.target;
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      histPos = clamp(histPos + (e.key === 'ArrowUp' ? -1 : 1), 0, history.length);
      inp.value = history[histPos] || '';
    } else if (e.key === 'Tab' && !e.shiftKey && inp.value.trim()) {
      const hits = WORDS[role].filter((w) => w.startsWith(inp.value.trim().toLowerCase()));
      if (!hits.length) return;
      e.preventDefault();
      if (hits.length === 1) inp.value = hits[0] + ' '; else tprint(hits.join('  '));
    }
  });

  function exec(line) {
    if (!line.trim()) return;
    if (history[history.length - 1] !== line.trim()) history.push(line.trim());
    histPos = history.length;
    runCommand(line);
  }

  function runCommand(line) {
    const [cmd, arg] = line.trim().toLowerCase().split(/\s+/);
    if (!cmd) return;
    termEcho(line.trim());
    if (role === 'hack') { execHack(cmd, arg); return; }
    const onoff = (a) => a === 'on' || a === 'вкл' || a === '1';
    switch (cmd) {
      case 'help': case '?': tprint(HELP); break;
      case 'watch': toggleWatch(); break;
      case 'hack': switchRole('hack'); break;
      case 'packet': {
        const n = arg === undefined ? sim.seq : parseInt(arg.replace('#', ''), 10);
        const p = sim.packets.get(n);
        if (!p) { tprint(sim.seq ? `пакета ${arg} нет, последний: ${sim.seq}` : 'пакетов ещё нет, введите start', 'e'); break; }
        renderInspector(p);
        tprint(`${p.json}\n${Array.from(p.frame.slice(0, 16)).map((b) => hex(b)).join(' ')} …\n${p.size} байт, CRC32 ${hex(p.crc, 8)}`, 'o'); break;
      }
      case 'start': case 'пуск': run(true); tprint('передача запущена', 'o'); break;
      case 'pause': case 'пауза': run(false); tprint('пауза', 'o'); break;
      case 'step': case 'пакет': { const p = stepOnce(); tprint(`пакет #${p.seq}: ${p.size} байт, смотрите «Разбор пакета»`, 'o'); break; }
      case 'load': {
        const mw = parseFloat(String(arg).replace(',', '.'));
        if (!(mw > 0)) { tprint('нужно число: load 120', 'e'); break; }
        setLoad(mw); tprint(`нагрузка турбины ${sim.load} МВт: через пару секунд это увидит офис`, 'o'); break;
      }
      case 'fiber': {
        const km = parseFloat(String(arg).replace(',', '.'));
        if (!(km > 0)) { tprint('нужно число: fiber 48', 'e'); break; }
        setKm(km);
        const o = sim.optics();
        tprint(`волокно ${ru(sim.km, 1)} км, запас света ${o.margin >= 0 ? '+' : ''}${ru(o.margin, 1)} дБ: ` +
          (o.margin > 0 ? 'света хватает' : 'света мало, часть пакетов придёт битой'), o.margin > 0 ? 'o' : 'e'); break;
      }
      case 'dirty': sim.setDirty(onoff(arg)); $('dirty').checked = sim.dirty; tprint(`грязный разъём: ${sim.dirty ? 'да' : 'нет'}`, 'o'); break;
      case 'bend': sim.setBend(onoff(arg)); $('bend').checked = sim.bend; tprint(`перегиб: ${sim.bend ? 'да' : 'нет'}`, 'o'); break;
      case 'repeat': { const n = parseInt(arg, 10); if (!(n >= 1 && n <= 3)) { tprint('нужно 1, 2 или 3', 'e'); break; } setRepeat(n); tprint(sim.repeat > 1 ? `каждый пакет уходит ${sim.repeat} раза, лишние копии Receiver отбросит` : 'каждый пакет уходит 1 раз', 'o'); break; }
      case 'attack': case 'атака': attack(); tprint('атакующий шлёт ARP, ping, UDP и TCP на завод…', 'o'); break;
      case 'cut': cut(true); tprint('волокно перерезано: офис не получает данные, турбина работает', 'o'); break;
      case 'restore': cut(false); tprint('волокно восстановлено: Receiver посчитает, сколько пакетов пропало', 'o'); break;
      case 'speed': { const x = parseFloat(String(arg).replace(',', '.')); if (![0.25, 0.5, 1, 2].includes(x)) { tprint('скорость: 0.25, 0.5, 1 или 2', 'e'); break; } sim.setSpeed(x); tprint(`скорость ${x}×`, 'o'); break; }
      case 'status': {
        const o = sim.optics(); const s = sim.stats;
        tprint([
          `линия: ${sim.cut ? 'обрыв' : 'цела'}, волокно ${ru(sim.km, 1)} км, запас света ${o.margin >= 0 ? '+' : ''}${ru(o.margin, 1)} дБ` +
            (sim.cut ? '' : o.margin > 0 ? ', света хватает' : ', света мало'),
          `Sender: отправлено ${s.sent}, пришло назад ${s.back}`,
          `Receiver: принято ${s.ok}, потеряно ${s.lost}, битых ${s.crc}, лишних копий ${s.dup}`
        ].join('\n'), 'o');
        break;
      }
      case 'reset': reset(); tprint('стенд сброшен', 'o'); break;
      case 'clear': out.innerHTML = ''; break;
      default: tprint(`неизвестная команда: ${cmd}. Введите help`, 'e');
    }
  }
  $('termForm').addEventListener('submit', (e) => { e.preventDefault(); exec($('termInput').value); $('termInput').value = ''; });

  function greet() {
    logS('готов: турбина TK‑1 → порт диода', 'dim');
    logR('слушаю порт диода, жду пакеты', 'dim');
  }

  // ---------------- main loop ----------------
  let last = performance.now();
  let rotor = 0;
  function frame(now) {
    const dt = (now - last) / 1000; last = now;
    sim.tick(dt);
    rotor = (rotor + dt * 300) % 360;
    $('rotor').setAttribute('transform', `rotate(${rotor.toFixed(1)} 60 60)`);
    drawPulses();
    drawScope();
    drawTrend();
    updateLive();
    requestAnimationFrame(frame);
  }

  // ---------------- start ----------------
  setRole('op');
  document.querySelectorAll('#roleSeg button').forEach((b) => b.addEventListener('click', () => switchRole(b.dataset.role)));
  tprint('Терминал оператора завода. Нажмите команду ниже или введите свою, help покажет все.\nВзломщик в офисе: переключатель справа сверху.');
  greet();
  renderGuide();
  layout();
  updateOptics(); updateCounters(); updateStatus();
  run(true); // no start button any more: the plant sends from the first second
  new ResizeObserver(() => layout()).observe(topo);
  document.addEventListener('fullscreenchange', () => setTimeout(layout, 60));
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(layout);
  requestAnimationFrame(frame);
})();
