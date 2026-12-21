/* JEBE demo stand: simulation engine (no DOM).
 * Models one-way telemetry: plant -> Sender -> TX laser -> one fiber -> RX photodiode -> Receiver -> office.
 * Everything here is a teaching model with demo values; it does not talk to real hardware. */
(function (global) {
  'use strict';

  // ---------- helpers ----------
  const CRC_TABLE = (function () {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  function utf8(str) {
    return new TextEncoder().encode(str);
  }

  // small seeded PRNG so a demo run is repeatable after reset
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // complementary error function (Numerical Recipes erfcc, |error| < 1.2e-7)
  function erfc(x) {
    const z = Math.abs(x);
    const t = 1 / (1 + 0.5 * z);
    const r = t * Math.exp(-z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 +
      t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
    return x >= 0 ? r : 2 - r;
  }

  // typical single-mode 1310 nm link; demo values, not a datasheet
  const OPTICS = {
    txDbm: -5,        // laser output
    sensDbm: -20,     // receiver sensitivity (BER 1e-12)
    dbPerKm: 0.35,    // fiber attenuation at 1310 nm
    connectorsDb: 1,  // two clean connectors, 0.5 dB each
    dirtyDb: 3,       // dirty connector
    bendDb: 6,        // tight bend
    qAtSens: 7        // Q factor at sensitivity (BER about 1e-12)
  };

  const BASE_CLOCK = 12 * 3600; // demo clock starts at 12:00:00

  function clockStr(t, ms) {
    const s = BASE_CLOCK + t;
    const hh = Math.floor(s / 3600) % 24, mm = Math.floor(s / 60) % 60, ss = Math.floor(s) % 60;
    const p = (n) => String(n).padStart(2, '0');
    let out = `${p(hh)}:${p(mm)}:${p(ss)}`;
    if (ms) out += '.' + String(Math.floor((s % 1) * 1000)).padStart(3, '0');
    return out;
  }

  // ---------- simulation ----------
  class Sim {
    constructor(seed) {
      this.listeners = {};
      this.seed = seed || 42;
      this.reset();
    }

    on(ev, fn) { (this.listeners[ev] = this.listeners[ev] || []).push(fn); }
    emit(ev, data) { (this.listeners[ev] || []).forEach((fn) => fn(data)); }

    reset() {
      this.rng = mulberry32(this.seed);
      this.t = 0;
      this.running = false;
      this.speed = 1;
      this.period = 1.0;      // seconds between telemetry packets
      this.flight = 1.15;     // seconds a pulse needs to cross the fiber (slowed down so people can see it)
      this.nextAt = 0.15;
      this.seq = 0;
      this.repeat = 1;
      this.km = 2;
      this.dirty = false;
      this.bend = false;
      this.cut = false;
      this.hacked = false;
      this.stepping = null;   // seq being shown slowly in single-packet mode
      this.inflight = [];
      this.attacks = [];
      this.nextId = 1;
      this.stats = { sent: 0, copies: 0, back: 0, ok: 0, lost: 0, dup: 0, crc: 0, blocked: 0 };
      this.seen = new Set();
      this.maxSeq = 0;
      this.pending = new Map();
      this.lastRx = null;
      this.lastVals = null;
      this.history = [];      // accepted values for the office chart: {t, mw}
      this.packets = new Map();
      // typical 200 MW steam turbine: 3000 rpm (50 Hz grid), 540 °C and 12.8 MPa live steam
      this.load = 180;        // load set by the plant operator, MW
      this.mwBase = this.load;
      this.plant = { mw: 180, rpm: 3000, steam: 540, p: 12.8 };
      this.emit('reset');
    }

    // ----- optics -----
    optics() {
      const lossDb = this.km * OPTICS.dbPerKm + OPTICS.connectorsDb + (this.dirty ? OPTICS.dirtyDb : 0) + (this.bend ? OPTICS.bendDb : 0);
      const rxDbm = OPTICS.txDbm - lossDb;
      const margin = rxDbm - OPTICS.sensDbm;
      // receiver noise is roughly constant, so Q scales with received optical power
      const q = OPTICS.qAtSens * Math.pow(10, margin / 10);
      const ber = Math.min(0.5, 0.5 * erfc(q / Math.SQRT2));
      return { lossDb, rxDbm, margin, q, ber };
    }

    frameErrorProb(bits) {
      const { ber } = this.optics();
      return 1 - Math.pow(1 - ber, bits);
    }

    // ----- controls -----
    setRunning(on) {
      if (this.running === on) return;
      this.running = on;
      if (!on) this.stepping = null;
      this.emit('state');
    }

    setSpeed(x) { this.speed = x; this.emit('state'); }
    setRepeat(n) { this.repeat = Math.max(1, Math.min(3, n | 0)); this.emit('state'); }
    setKm(km) { this.km = Math.max(0.1, Math.min(60, km)); this.emit('optics'); }
    setDirty(on) { this.dirty = !!on; this.emit('optics'); }
    setBend(on) { this.bend = !!on; this.emit('optics'); }

    setLoad(mw) { this.load = Math.max(100, Math.min(200, mw)); this.emit('load'); }

    setCut(on) {
      this.cut = !!on;
      this.emit('cut', { on: this.cut });
      if (this.cut && !this.running) this.setRunning(true);
    }

    // one packet, slowly, then pause
    stepOnce() {
      this.running = true;
      const pkt = this.makePacket();
      this.stepping = pkt.seq;
      this.send(pkt, 4.2);
      this.emit('state');
      return pkt;
    }

    // custom: optional list of {k, txt}; without it the standard wave is sent
    attack(custom) {
      this.hacked = true;
      const list = custom || [
        { k: 'ARP', txt: 'ARP: кто такой 10.10.0.2?' },
        { k: 'ping', txt: 'ping 10.10.0.2' },
        { k: 'UDP', txt: 'UDP на Sender: STOP TURBINE' },
        { k: 'TCP', txt: 'TCP на ПЛК: новая уставка' }
      ];
      list.forEach((a, i) => {
        const t0 = this.t + 0.2 + i * 0.55;
        this.attacks.push({ id: this.nextId++, k: a.k, txt: a.txt, term: !!custom, t0, t1: t0 + 1.1, done: false });
      });
      this.attackWave = this.attacks.filter((a) => !a.done).length;
      this.emit('attackStart', { n: list.length });
      if (!this.running) this.setRunning(true);
    }

    // ----- packets -----
    makePacket() {
      const p = this.plant;
      this.seq += 1;
      const payload = {
        seq: this.seq,
        ts: clockStr(this.t, true),
        src: 'TURBINE-1',
        mw: Math.round(p.mw),
        rpm: Math.round(p.rpm),
        steam: +p.steam.toFixed(1),
        p: +p.p.toFixed(2)
      };
      const json = JSON.stringify(payload);
      const body = utf8(json);
      const crc = crc32(body);
      const frame = new Uint8Array(body.length + 4);
      frame.set(body);
      frame[body.length] = (crc >>> 24) & 0xff;
      frame[body.length + 1] = (crc >>> 16) & 0xff;
      frame[body.length + 2] = (crc >>> 8) & 0xff;
      frame[body.length + 3] = crc & 0xff;
      const pkt = { seq: this.seq, payload, json, frame, crc, size: frame.length, bits: frame.length * 8 };
      this.packets.set(pkt.seq, pkt);
      if (this.packets.size > 80) this.packets.delete(this.packets.keys().next().value);
      return pkt;
    }

    send(pkt, flight) {
      const fly = flight || this.flight;
      const fer = this.frameErrorProb(pkt.bits);
      const copies = [];
      for (let c = 0; c < this.repeat; c++) {
        const t0 = this.t + c * 0.16;
        const corrupt = this.rng() < fer;
        // where bit errors show on the scope (first 48 bits are drawn)
        const flips = corrupt ? [Math.floor(this.rng() * 48)] : [];
        if (corrupt && this.rng() < 0.5) flips.push(Math.floor(this.rng() * 48));
        const f = { id: this.nextId++, pkt, copy: c, t0, t1: t0 + fly, corrupt, flips, dead: false, arrived: false, noiseSeed: (this.rng() * 1e9) | 0 };
        this.inflight.push(f);
        copies.push(f);
      }
      this.stats.sent += 1;
      this.stats.copies += copies.length;
      this.emit('send', { pkt, copies, fer });
    }

    arrive(f) {
      f.arrived = true;
      const s = f.pkt.seq;
      if (f.corrupt) {
        this.stats.crc += 1;
        this.emit('rx', { kind: 'crc', f });
        return;
      }
      if (this.seen.has(s)) {
        this.stats.dup += 1;
        this.emit('rx', { kind: 'dup', f });
        return;
      }
      this.seen.add(s);
      this.pending.delete(s);
      this.stats.ok += 1;
      if (s > this.maxSeq) {
        for (let k = this.maxSeq + 1; k < s; k++) {
          if (!this.seen.has(k) && !this.pending.has(k)) this.pending.set(k, this.t + 1.6);
        }
        this.maxSeq = s;
      }
      this.lastRx = this.t;
      this.lastVals = f.pkt.payload;
      this.history.push({ t: this.t, mw: f.pkt.payload.mw, seq: s });
      if (this.history.length > 120) this.history.shift();
      this.emit('rx', { kind: 'ok', f });
    }

    // ----- main loop -----
    tick(dtReal) {
      if (!this.running) return;
      const sp = this.stepping ? 1 : this.speed;
      const dt = Math.min(0.1, dtReal) * sp;
      this.t += dt;

      // plant keeps working whatever happens in the office
      const t = this.t;
      // the grid holds the speed near 3000 rpm at any load; the load ramp is sped up for the demo
      this.mwBase += (this.load - this.mwBase) * (1 - Math.exp(-dt / 1.5));
      this.plant.mw = this.mwBase + 0.7 * Math.sin(t / 3.1);
      this.plant.rpm = 3000 + 1.6 * Math.sin(t / 6.5) + 0.8 * Math.sin(t / 1.7);
      this.plant.steam = 540 + 1.6 * Math.sin(t / 11);
      this.plant.p = 12.8 + 0.05 * Math.sin(t / 5);

      if (!this.stepping && this.t >= this.nextAt) {
        this.nextAt = this.t + this.period;
        this.send(this.makePacket());
      }

      for (const f of this.inflight) {
        if (f.dead || f.arrived || this.t < f.t0) continue;
        const prog = (this.t - f.t0) / (f.t1 - f.t0);
        if (this.cut && prog >= 0.5) {
          f.dead = true;
          this.emit('pulseDie', { f });
          continue;
        }
        if (prog >= 1) this.arrive(f);
      }
      this.inflight = this.inflight.filter((f) => !(f.dead || f.arrived) || this.t - f.t1 < 0.6);

      for (const a of this.attacks) {
        if (!a.done && this.t >= a.t1) {
          a.done = true;
          this.stats.blocked += 1;
          this.emit('attackBlocked', { a });
          if (this.attacks.every((x) => x.done)) this.emit('attackDone', { n: this.attackWave || this.attacks.length });
        }
      }
      this.attacks = this.attacks.filter((a) => !a.done || this.t - a.t1 < 1.6);

      for (const [k, deadline] of this.pending) {
        if (this.t >= deadline && !this.seen.has(k)) {
          this.pending.delete(k);
          this.stats.lost += 1;
          this.emit('rx', { kind: 'lost', seq: k });
        }
      }

      if (this.stepping && !this.inflight.some((f) => f.pkt.seq === this.stepping && !f.dead && !f.arrived)) {
        this.stepping = null;
        this.running = false;
        this.emit('stepDone');
        this.emit('state');
      }
      this.emit('tick');
    }
  }

  global.JebeSim = { Sim, OPTICS, clockStr, crc32 };
})(window);
