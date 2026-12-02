/* ==========================================================================
   NeoGuardian — Synthetic Telemetry, Waveform Preview & Failover Demo
   ========================================================================== */

(() => {
  'use strict';

  const SCENARIOS = {
    normal: { label: 'Baseline Stable', hr: 138, spo2: 97, temp: 36.8, rr: 44, weight: 1840 },
    apnea: { label: 'Apnea Event', hr: 96, spo2: 86, temp: 36.6, rr: 14, weight: 1840 },
    sepsis: { label: 'Late-Onset Sepsis', hr: 178, spo2: 91, temp: 38.4, rr: 62, weight: 1835 },
    rds: { label: 'RDS Decompensation', hr: 164, spo2: 85, temp: 36.4, rr: 72, weight: 1840 },
  };

  const state = {
    scenario: 'normal',
    paused: false,
    ecgEnabled: true,
    primaryFailed: false,
    failoverTransitioning: false,
    activeController: 'primary',
    activeFault: 'none',
    vitals: { ...SCENARIOS.normal },
    target: { ...SCENARIOS.normal },
    history: {
      hr: Array(24).fill(138),
      spo2: Array(24).fill(97),
      rr: Array(24).fill(44),
    },
    phase: 0,
    respPhase: 0,
  };

  const el = {
    liveClock: document.getElementById('liveClock'),
    connIndicator: document.getElementById('connIndicator'),
    connLabel: document.getElementById('connLabel'),
    pauseBtn: document.getElementById('pauseStreamBtn'),
    pauseLabel: document.getElementById('pauseStreamLabel'),
    themeBtn: document.getElementById('themeToggleBtn'),
    themeLabel: document.getElementById('themeLabel'),
    failoverBtn: document.getElementById('failoverBtn'),
    failoverBtnLabel: document.getElementById('failoverBtnLabel'),
    ecgToggleBtn: document.getElementById('ecgToggleBtn'),
    ecgStateText: document.getElementById('ecgStateText'),
    faultSelect: document.getElementById('faultSelect'),
    acqMeta: document.getElementById('acqMeta'),
    packetRateText: document.getElementById('packetRateText'),
    failoverPill: document.getElementById('failoverPill'),
    pipePrimary: document.getElementById('pipePrimary'),
    pipeBackup: document.getElementById('pipeBackup'),
    espPrimaryBox: document.getElementById('espPrimaryBox'),
    espBackupBox: document.getElementById('espBackupBox'),
    espPrimaryState: document.getElementById('espPrimaryState'),
    espBackupState: document.getElementById('espBackupState'),
    wifiRssi: document.getElementById('wifiRssi'),
    serverUptime: document.getElementById('serverUptime'),
    eventLog: document.getElementById('eventLog'),
    clearLogBtn: document.getElementById('clearLogBtn'),
    canvas: document.getElementById('waveformCanvas'),
  };

  function nowTime() {
    return new Date().toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }

  function updateClock() {
    el.liveClock.textContent = nowTime();
  }
  updateClock();
  setInterval(updateClock, 1000);

  function addLog(message, level = 'info') {
    const li = document.createElement('li');
    li.className = `log-item log-${level}`;
    li.innerHTML = `<span class="log-time">${nowTime()}</span><span>${message}</span>`;
    el.eventLog.prepend(li);
    while (el.eventLog.children.length > 30) {
      el.eventLog.lastElementChild.remove();
    }
  }

  // Theme
  function initTheme() {
    const prefersLight = window.matchMedia('(prefers-color-scheme: light)').matches;
    const saved = localStorage.getItem('ng-theme');
    applyTheme(saved || (prefersLight ? 'light' : 'dark'));
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    el.themeLabel.textContent = theme === 'dark' ? 'Light' : 'Dark';
  }

  el.themeBtn.addEventListener('click', () => {
    const next = (document.documentElement.getAttribute('data-theme') || 'dark') === 'dark' ? 'light' : 'dark';
    localStorage.setItem('ng-theme', next);
    applyTheme(next);
  });

  // Freeze / Resume
  el.pauseBtn.addEventListener('click', () => {
    state.paused = !state.paused;
    el.pauseLabel.textContent = state.paused ? 'Resume' : 'Freeze';
    el.connIndicator.classList.toggle('paused', state.paused);
    el.connLabel.textContent = state.paused
      ? 'FROZEN'
      : `SIM · ${state.activeController === 'primary' ? 'ESP32-A' : 'ESP32-B'}`;
    addLog(state.paused ? 'Demo animation paused.' : 'Demo animation resumed.', state.paused ? 'warn' : 'ok');
  });

  // Synthetic scenario presets
  document.querySelectorAll('.tab-btn[data-scenario]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn[data-scenario]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      const key = btn.dataset.scenario;
      state.scenario = key;
      state.target = { ...SCENARIOS[key] };
      addLog(`Synthetic scenario set to "${SCENARIOS[key].label}".`, key === 'normal' ? 'ok' : 'warn');
    });
  });

  // Synthetic ECG-style waveform preview toggle
  el.ecgToggleBtn.addEventListener('click', () => {
    state.ecgEnabled = !state.ecgEnabled;
    el.ecgToggleBtn.setAttribute('aria-pressed', String(state.ecgEnabled));
    el.ecgStateText.textContent = state.ecgEnabled ? 'ON' : 'OFF';
    document.getElementById('chip-ad8232').className = `bus-chip ${state.ecgEnabled ? 'ok' : 'off'}`;
    addLog(`ECG-style mock preview ${state.ecgEnabled ? 'enabled' : 'disabled'}.`, 'info');
  });

  // Sensor Fault Selector
  el.faultSelect.addEventListener('change', (e) => {
    const prev = state.activeFault;
    state.activeFault = e.target.value;
    ['max30102', 'ds18b20', 'rr', 'hx711'].forEach((s) => {
      const chip = document.getElementById(`chip-${s}`);
      if (chip) chip.className = `bus-chip ${state.activeFault === s ? 'fault' : 'ok'}`;
    });
    if (state.activeFault === 'none') {
      addLog(`Simulated sensor status restored (${prev.toUpperCase()}).`, 'ok');
    } else {
      addLog(`SIMULATED SENSOR FAULT: ${state.activeFault.toUpperCase()}.`, 'crit');
    }
    renderVitals();
  });

  // Self-Healing Dual-ESP32 Failover
  el.failoverBtn.addEventListener('click', () => {
    if (state.failoverTransitioning) return;

    if (!state.primaryFailed) {
      state.primaryFailed = true;
      state.failoverTransitioning = true;
      el.espPrimaryBox.className = 'mcu-node failed';
      el.espPrimaryState.textContent = 'FAULT · HEARTBEAT LOST';
      el.pipePrimary.className = 'sch-line failed';
      el.failoverPill.textContent = 'DETECTING FAULT · SWITCHING...';
      el.failoverPill.classList.add('failover-active');
      addLog('DEMO EVENT: Simulating ESP32-A fault and switching to ESP32-B...', 'crit');

      setTimeout(() => {
        state.activeController = 'backup';
        state.failoverTransitioning = false;
        el.espBackupBox.className = 'mcu-node active';
        el.espBackupState.textContent = 'SIM · ACTIVE BACKUP';
        el.pipeBackup.className = 'sch-line active';
        el.acqMeta.textContent = 'Simulated trace · backup scenario';
        if (!state.paused) el.connLabel.textContent = 'SIM · ESP32-B';
        el.failoverPill.textContent = 'DEMO SWITCH · ESP32-B ACTIVE';
        el.failoverBtn.classList.add('recover-mode');
        el.failoverBtnLabel.textContent = 'Restore Primary ESP32';
        el.serverUptime.textContent = 'SIMULATION ONLY';
        addLog('DEMO EVENT: Simulated controller switch to ESP32-B completed.', 'ok');
      }, 1000);
    } else {
      state.primaryFailed = false;
      state.activeController = 'primary';
      el.espPrimaryBox.className = 'mcu-node active';
      el.espPrimaryState.textContent = 'SIM · PRIMARY';
      el.espBackupBox.className = 'mcu-node standby';
      el.espBackupState.textContent = 'SIM · STANDBY';
      el.pipePrimary.className = 'sch-line active';
      el.pipeBackup.className = 'sch-line standby';
      el.acqMeta.textContent = 'Simulated trace · no hardware input';
      if (!state.paused) el.connLabel.textContent = 'SIM · ESP32-A';
      el.failoverPill.textContent = 'DEMO PRIMARY · STANDBY';
      el.failoverPill.classList.remove('failover-active');
      el.failoverBtn.classList.remove('recover-mode');
      el.failoverBtnLabel.textContent = 'Inject Primary ESP32 Fault';
      el.serverUptime.textContent = 'SIMULATION ONLY';
      addLog('DEMO EVENT: Simulated primary-controller recovery.', 'ok');
    }
  });

  el.clearLogBtn.addEventListener('click', () => {
    el.eventLog.innerHTML = '';
    addLog('Audit log cleared.', 'info');
  });

  // Illustrative threshold scores only; this is not a trained or clinically validated model.
  function computeDemoScores(v) {
    let apnea = 6;
    if (v.rr < 25) apnea += (25 - v.rr) * 3.2;
    if (v.spo2 < 92) apnea += (92 - v.spo2) * 5.2;
    if (v.hr < 105) apnea += (105 - v.hr) * 1.4;
    apnea = Math.min(97, Math.max(4, Math.round(apnea)));

    let sepsis = 8;
    if (v.temp > 37.6) sepsis += (v.temp - 37.6) * 42;
    if (v.temp < 36.2) sepsis += (36.2 - v.temp) * 30;
    if (v.hr > 162) sepsis += (v.hr - 162) * 1.8;
    if (v.rr > 55) sepsis += (v.rr - 55) * 1.5;
    if (v.spo2 < 93) sepsis += (93 - v.spo2) * 2.5;
    sepsis = Math.min(96, Math.max(5, Math.round(sepsis)));

    let rds = 7;
    if (v.rr > 58) rds += (v.rr - 58) * 3.1;
    if (v.spo2 < 93) rds += (93 - v.spo2) * 5.4;
    if (v.hr > 155) rds += (v.hr - 155) * 1.1;
    if (v.temp < 36.5) rds += (36.5 - v.temp) * 14;
    rds = Math.min(98, Math.max(4, Math.round(rds)));

    return { apnea, sepsis, rds };
  }

  function riskTier(score) {
    if (score >= 65) return { label: 'High Demo Score', cls: 'high' };
    if (score >= 30) return { label: 'Moderate Demo Score', cls: 'mod' };
    return { label: 'Low Demo Score', cls: 'low' };
  }

  function renderAI(risks) {
    let maxScore = 0;
    ['apnea', 'sepsis', 'rds'].forEach((key) => {
      const score = risks[key];
      if (score > maxScore) maxScore = score;
      const tier = riskTier(score);
      document.getElementById(`pct-${key}`).textContent = String(score);
      const tag = document.getElementById(`tag-${key}`);
      tag.textContent = tier.label;
      tag.className = `risk-tag tag-${tier.cls}`;
      const bar = document.getElementById(`bar-${key}`);
      bar.style.width = `${score}%`;
      bar.className = `cds-bar-fill fill-${tier.cls}`;
    });

    const overall = riskTier(maxScore);
    const badge = document.getElementById('overallRiskBadge');
    badge.className = `overall-badge risk-${overall.cls}`;
    document.getElementById('overallRiskText').textContent = overall.label.toUpperCase();
    document.getElementById('inferenceLatency').textContent = 'Threshold rules only';
  }

  function drawSparkline(canvasId, data, color, minVal, maxVal) {
    const c = document.getElementById(canvasId);
    if (!c) return;
    const sctx = c.getContext('2d');
    const w = c.width;
    const h = c.height;
    sctx.clearRect(0, 0, w, h);

    sctx.strokeStyle = color;
    sctx.lineWidth = 1.6;
    sctx.beginPath();
    data.forEach((val, i) => {
      const x = (i / (data.length - 1)) * w;
      const norm = Math.min(1, Math.max(0, (val - minVal) / (maxVal - minVal)));
      const y = h - 3 - norm * (h - 6);
      if (i === 0) sctx.moveTo(x, y);
      else sctx.lineTo(x, y);
    });
    sctx.stroke();
  }

  function renderVitals() {
    const v = state.vitals;
    const maxFault = state.activeFault === 'max30102';
    const tempFault = state.activeFault === 'ds18b20';
    const rrFault = state.activeFault === 'rr';
    const wFault = state.activeFault === 'hx711';

    document.getElementById('card-hr').classList.toggle('sensor-fault', maxFault);
    document.getElementById('card-spo2').classList.toggle('sensor-fault', maxFault);
    document.getElementById('card-temp').classList.toggle('sensor-fault', tempFault);
    document.getElementById('card-rr').classList.toggle('sensor-fault', rrFault);
    document.getElementById('card-weight').classList.toggle('sensor-fault', wFault);

    if (maxFault) {
      document.getElementById('val-hr').textContent = '---';
      document.getElementById('val-spo2').textContent = '--';
      document.getElementById('status-hr').className = 'state-chip crit';
      document.getElementById('status-hr').textContent = 'SENSOR FAULT';
      document.getElementById('status-spo2').className = 'state-chip crit';
      document.getElementById('status-spo2').textContent = 'SENSOR FAULT';
    } else {
      const hr = Math.round(v.hr);
      const spo2 = Math.round(v.spo2);
      document.getElementById('val-hr').textContent = hr;
      document.getElementById('val-spo2').textContent = spo2;
      const hrOk = hr >= 110 && hr <= 160;
      const spo2Ok = spo2 >= 94;
      document.getElementById('status-hr').className = `state-chip ${hrOk ? 'ok' : 'warn'}`;
      document.getElementById('status-hr').textContent = hrOk ? 'IN DEMO RANGE' : 'OUT OF DEMO RANGE';
      document.getElementById('status-spo2').className = `state-chip ${spo2Ok ? 'ok' : spo2 >= 90 ? 'warn' : 'crit'}`;
      document.getElementById('status-spo2').textContent = spo2Ok ? 'IN DEMO RANGE' : 'OUT OF DEMO RANGE';

      drawSparkline('spark-hr', state.history.hr, '#10b981', 80, 200);
      drawSparkline('spark-spo2', state.history.spo2, '#06b6d4', 80, 100);
    }

    if (rrFault) {
      document.getElementById('val-rr').textContent = '--';
      document.getElementById('status-rr').className = 'state-chip crit';
      document.getElementById('status-rr').textContent = 'SENSOR FAULT';
    } else {
      const rr = Math.round(v.rr);
      document.getElementById('val-rr').textContent = rr;
      const rrOk = rr >= 30 && rr <= 60;
      document.getElementById('status-rr').className = `state-chip ${rrOk ? 'ok' : 'crit'}`;
      document.getElementById('status-rr').textContent = rrOk ? 'IN DEMO RANGE' : 'OUT OF DEMO RANGE';
      drawSparkline('spark-rr', state.history.rr, '#38bdf8', 10, 80);
    }

    if (tempFault) {
      document.getElementById('val-temp').textContent = '--.-';
      document.getElementById('status-temp').className = 'state-chip crit';
      document.getElementById('status-temp').textContent = 'SENSOR FAULT';
    } else {
      document.getElementById('val-temp').textContent = v.temp.toFixed(1);
      const tOk = v.temp >= 36.5 && v.temp <= 37.5;
      document.getElementById('status-temp').className = `state-chip ${tOk ? 'ok' : 'warn'}`;
      document.getElementById('status-temp').textContent = tOk ? 'IN DEMO RANGE' : 'OUT OF DEMO RANGE';
    }

    if (wFault) {
      document.getElementById('val-weight').textContent = '----';
      document.getElementById('status-weight').className = 'state-chip crit';
      document.getElementById('status-weight').textContent = 'SENSOR FAULT';
    } else {
      const wText = `${Math.round(v.weight).toLocaleString()}`;
      document.getElementById('val-weight').textContent = wText;
      document.getElementById('headerWeight').textContent = `${wText} g`;
      document.getElementById('status-weight').className = 'state-chip ok';
      document.getElementById('status-weight').textContent = 'SAMPLE ONLY';
    }

    renderAI(computeDemoScores(v));
  }

  // Synthetic value update loop
  setInterval(() => {
    if (state.paused) return;

    const ease = 0.25;
    state.vitals.hr += (state.target.hr - state.vitals.hr) * ease + (Math.random() - 0.5) * 2.0;
    state.vitals.spo2 += (state.target.spo2 - state.vitals.spo2) * ease + (Math.random() - 0.5) * 0.5;
    state.vitals.temp += (state.target.temp - state.vitals.temp) * ease + (Math.random() - 0.5) * 0.05;
    state.vitals.rr += (state.target.rr - state.vitals.rr) * ease + (Math.random() - 0.5) * 1.4;

    state.history.hr.push(state.vitals.hr);
    state.history.hr.shift();
    state.history.spo2.push(state.vitals.spo2);
    state.history.spo2.shift();
    state.history.rr.push(state.vitals.rr);
    state.history.rr.shift();

    const rssi = state.activeController === 'primary' ? -47 - Math.round(Math.random() * 3) : -52 - Math.round(Math.random() * 3);
    el.wifiRssi.textContent = `DEMO · ${rssi} dBm`;
    el.packetRateText.textContent = state.failoverTransitioning
      ? 'FAILOVER HANDSHAKE IN PROGRESS...'
      : `DEMO · ${41 + Math.round(Math.random() * 3)} pkt/s · SIMULATED`;

    renderVitals();
  }, 950);

  // Animated synthetic 3-channel waveform preview
  const ctx = el.canvas.getContext('2d');
  const N = 360;
  const ecgBuf = new Float32Array(N);
  const plethBuf = new Float32Array(N);
  const respBuf = new Float32Array(N);
  let sweepIdx = 0;

  function ecgSample(p) {
    const x = p % 1;
    if (x > 0.1 && x < 0.2) return 0.18 * Math.sin(((x - 0.1) / 0.1) * Math.PI);
    if (x >= 0.28 && x < 0.31) return -0.22;
    if (x >= 0.31 && x < 0.35) return 1.05;
    if (x >= 0.35 && x < 0.39) return -0.35;
    if (x >= 0.5 && x < 0.66) return 0.28 * Math.sin(((x - 0.5) / 0.16) * Math.PI);
    return (Math.random() - 0.5) * 0.025;
  }

  function plethSample(p) {
    // Dicrotic-notch arterial pulse wave
    const x = (p + 0.82) % 1;
    return Math.sin(x * Math.PI) * 0.75 + Math.sin(x * Math.PI * 2) * 0.22;
  }

  function resizeCanvas() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = el.canvas.getBoundingClientRect();
    el.canvas.width = rect.width * dpr;
    el.canvas.height = rect.height * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  window.addEventListener('resize', resizeCanvas);
  resizeCanvas();

  function drawChannel(buf, midY, amp, color, w) {
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.9;
    const gap = 8;

    // Draw segment before sweep bar and segment after sweep bar (hospital monitor erase gap)
    ctx.beginPath();
    let started = false;
    for (let i = 0; i < N; i++) {
      const dist = (i - sweepIdx + N) % N;
      if (dist < gap) {
        started = false;
        continue;
      }
      const x = (i / (N - 1)) * w;
      const y = midY - buf[i] * amp;
      if (!started) {
        ctx.moveTo(x, y);
        started = true;
      } else {
        ctx.lineTo(x, y);
      }
    }
    ctx.stroke();
  }

  function drawScope() {
    const w = el.canvas.clientWidth;
    const h = el.canvas.clientHeight;

    if (!state.paused) {
      state.phase += (state.vitals.hr / 60) * 0.02;
      state.respPhase += (state.vitals.rr / 60) * 0.022;

      const maxFault = state.activeFault === 'max30102';
      const rrFault = state.activeFault === 'rr';

      ecgBuf[sweepIdx] = maxFault || !state.ecgEnabled ? 0 : ecgSample(state.phase);
      plethBuf[sweepIdx] = maxFault ? 0 : plethSample(state.phase);
      respBuf[sweepIdx] = rrFault ? 0 : Math.sin(state.respPhase * Math.PI * 2) * 0.65;

      sweepIdx = (sweepIdx + 1) % N;
    }

    ctx.clearRect(0, 0, w, h);

    // Subtle Clinical Grid
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.065)';
    ctx.lineWidth = 1;
    const step = 28;
    for (let x = 0; x < w; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let y = 0; y < h; y += step) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    // 3 Dedicated Channels
    drawChannel(ecgBuf, h * 0.22, h * 0.14, '#10b981', w);
    drawChannel(plethBuf, h * 0.54, h * 0.11, '#06b6d4', w);
    drawChannel(respBuf, h * 0.83, h * 0.10, '#38bdf8', w);

    // Crisp Sweep Cursor Line
    const sweepX = (sweepIdx / (N - 1)) * w;
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.22)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(sweepX, 0);
    ctx.lineTo(sweepX, h);
    ctx.stroke();

    requestAnimationFrame(drawScope);
  }

  initTheme();
  renderVitals();
  addLog('NeoGuardian synthetic dashboard demo initialized.', 'ok');
  addLog('Waveforms, readings, and scoring are generated locally for demonstration.', 'info');
  requestAnimationFrame(drawScope);

  // ========================================================================
  // Synthetic sample records, trend chart, and CSV export
  // ========================================================================
  const DEFAULT_RECORDS = [
    { ts: '2026-12-02 21:00', ctrl: 'ESP32-A', hr: 138, spo2: 97, temp: 36.8, rr: 44, weight: 1840, risk: 'Low demo score (8/11/9 points)', status: 'Baseline scenario', cat: 'normal' },
    { ts: '2026-12-02 19:30', ctrl: 'ESP32-A', hr: 142, spo2: 96, temp: 36.9, rr: 46, weight: 1838, risk: 'Low demo score (9/12/10 points)', status: 'Synthetic post-feed example', cat: 'normal' },
    { ts: '2026-12-02 18:15', ctrl: 'ESP32-B', hr: 140, spo2: 96, temp: 36.8, rr: 45, weight: 1838, risk: 'Low demo score (8/11/9 points)', status: 'Simulated failover event', cat: 'failover' },
    { ts: '2026-12-02 16:40', ctrl: 'ESP32-A', hr: 166, spo2: 90, temp: 37.9, rr: 60, weight: 1835, risk: 'Moderate demo score (24/58/46 points)', status: 'Synthetic elevated-value scenario', cat: 'alert' },
    { ts: '2026-12-02 14:20', ctrl: 'ESP32-A', hr: 135, spo2: 98, temp: 36.7, rr: 42, weight: 1832, risk: 'Low demo score (6/8/7 points)', status: 'Baseline scenario', cat: 'normal' },
    { ts: '2026-12-02 11:50', ctrl: 'ESP32-A', hr: 102, spo2: 88, temp: 36.6, rr: 18, weight: 1830, risk: 'High demo score (68/14/41 points)', status: 'Synthetic low-value scenario', cat: 'alert' },
    { ts: '2026-12-02 09:10', ctrl: 'ESP32-A', hr: 139, spo2: 97, temp: 36.8, rr: 43, weight: 1828, risk: 'Low demo score (7/10/8 points)', status: 'Synthetic morning example', cat: 'normal' },
    { ts: '2026-12-02 06:00', ctrl: 'ESP32-B', hr: 136, spo2: 96, temp: 36.7, rr: 41, weight: 1824, risk: 'Low demo score (8/10/9 points)', status: 'Simulated controller event', cat: 'failover' },
    { ts: '2026-12-02 03:30', ctrl: 'ESP32-A', hr: 134, spo2: 97, temp: 36.8, rr: 40, weight: 1822, risk: 'Low demo score (6/9/7 points)', status: 'Synthetic overnight example', cat: 'normal' },
    { ts: '2026-12-02 00:45', ctrl: 'ESP32-A', hr: 141, spo2: 96, temp: 36.9, rr: 45, weight: 1820, risk: 'Low demo score (8/11/9 points)', status: 'Synthetic baseline example', cat: 'normal' },
  ];

  function loadRecords() {
    try {
      const raw = localStorage.getItem('ng-records-v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch (_) { /* fallback to defaults */ }
    return [...DEFAULT_RECORDS];
  }

  let records = loadRecords();
  const recordsBody = document.getElementById('recordsBody');
  const recordsFilter = document.getElementById('recordsFilter');
  const recordsCountTag = document.getElementById('recordsCountTag');
  const trendCanvas = document.getElementById('trendChart');
  const tctx = trendCanvas.getContext('2d');

  function drawTrendChart(list) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = trendCanvas.getBoundingClientRect();
    if (!rect.width) return;
    trendCanvas.width = rect.width * dpr;
    trendCanvas.height = rect.height * dpr;
    tctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const w = rect.width;
    const h = rect.height;
    tctx.clearRect(0, 0, w, h);

    // Grid lines
    tctx.strokeStyle = 'rgba(56, 189, 248, 0.08)';
    tctx.lineWidth = 1;
    for (let i = 1; i <= 3; i++) {
      const y = (h / 4) * i;
      tctx.beginPath();
      tctx.moveTo(0, y);
      tctx.lineTo(w, y);
      tctx.stroke();
    }

    const chronological = [...list].reverse();
    if (chronological.length < 2) return;

    const padX = 22;
    const padY = 18;
    const plotW = w - padX * 2;
    const plotH = h - padY * 2 - 14;

    const series = [
      { key: 'hr', color: '#10b981', min: 80, max: 200, mul: 1 },
      { key: 'spo2', color: '#06b6d4', min: 75, max: 105, mul: 1 },
      { key: 'rr', color: '#38bdf8', min: 10, max: 80, mul: 1 },
      { key: 'temp', color: '#f59e0b', min: 350, max: 395, mul: 10 },
    ];

    series.forEach((s) => {
      tctx.strokeStyle = s.color;
      tctx.lineWidth = 1.8;
      tctx.beginPath();
      chronological.forEach((rec, idx) => {
        const x = padX + (idx / (chronological.length - 1)) * plotW;
        const val = rec[s.key] * s.mul;
        const norm = Math.min(1, Math.max(0, (val - s.min) / (s.max - s.min)));
        const y = padY + plotH - norm * plotH;
        if (idx === 0) tctx.moveTo(x, y);
        else tctx.lineTo(x, y);
      });
      tctx.stroke();

      // Points
      tctx.fillStyle = s.color;
      chronological.forEach((rec, idx) => {
        const x = padX + (idx / (chronological.length - 1)) * plotW;
        const val = rec[s.key] * s.mul;
        const norm = Math.min(1, Math.max(0, (val - s.min) / (s.max - s.min)));
        const y = padY + plotH - norm * plotH;
        tctx.beginPath();
        tctx.arc(x, y, 2.5, 0, Math.PI * 2);
        tctx.fill();
      });
    });

    // Time labels along bottom
    tctx.fillStyle = '#64748b';
    tctx.font = '10px "JetBrains Mono", monospace';
    tctx.textAlign = 'center';
    chronological.forEach((rec, idx) => {
      if (chronological.length > 8 && idx % 2 !== 0 && idx !== chronological.length - 1) return;
      const x = padX + (idx / (chronological.length - 1)) * plotW;
      const shortTime = rec.ts.slice(11, 16);
      tctx.fillText(shortTime, x, h - 4);
    });
  }

  function renderRecords() {
    const filter = recordsFilter.value;
    const filtered = filter === 'all' ? records : records.filter((r) => r.cat === filter);
    recordsCountTag.textContent = `${filtered.length} Record${filtered.length === 1 ? '' : 's'}`;

    recordsBody.innerHTML = '';
    filtered.forEach((rec) => {
      const tr = document.createElement('tr');
      const riskCls = rec.risk.startsWith('High') ? 'crit' : rec.risk.startsWith('Mod') ? 'warn' : 'ok';
      tr.innerHTML = `
        <th scope="row">${rec.ts}</th>
        <td class="mono">${rec.ctrl}</td>
        <td class="mono">${rec.hr}</td>
        <td class="mono">${rec.spo2}%</td>
        <td class="mono">${Number(rec.temp).toFixed(1)}</td>
        <td class="mono">${rec.rr}</td>
        <td class="mono">${Number(rec.weight).toLocaleString()}</td>
        <td><span class="state-chip ${riskCls}">${rec.risk}</span></td>
        <td>${rec.status}</td>
      `;
      recordsBody.appendChild(tr);
    });

    drawTrendChart(filtered);
  }

  recordsFilter.addEventListener('change', renderRecords);
  window.addEventListener('resize', () => renderRecords());

  document.getElementById('saveSnapshotBtn').addEventListener('click', () => {
    const v = state.vitals;
    const risks = computeDemoScores(v);
    const maxR = Math.max(risks.apnea, risks.sepsis, risks.rds);
    const tier = maxR >= 65 ? 'High' : maxR >= 30 ? 'Mod' : 'Low';
    const d = new Date();
    const ts = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    const newRec = {
      ts,
      ctrl: state.activeController === 'primary' ? 'ESP32-A' : 'ESP32-B',
      hr: Math.round(v.hr),
      spo2: Math.round(v.spo2),
      temp: Number(v.temp.toFixed(1)),
      rr: Math.round(v.rr),
      weight: Math.round(v.weight),
      risk: `${tier} demo score (${risks.apnea}/${risks.sepsis}/${risks.rds} points)`,
      status: `Synthetic ${SCENARIOS[state.scenario].label} example`,
      cat: maxR >= 30 ? 'alert' : state.activeController === 'backup' ? 'failover' : 'normal',
    };
    records.unshift(newRec);
    localStorage.setItem('ng-records-v1', JSON.stringify(records));
    renderRecords();
    addLog(`Synthetic demo snapshot saved locally (${ts}).`, 'ok');
  });

  document.getElementById('exportCsvBtn').addEventListener('click', () => {
    const header = 'Timestamp,Demo_Controller,HR_bpm,SpO2_pct,Temp_C,RR_br_min,Weight_g,Demo_Scores,Synthetic_Note\n';
    const rows = records
      .map((r) => `"${r.ts}","${r.ctrl}",${r.hr},${r.spo2},${r.temp},${r.rr},${r.weight},"${r.risk}","${r.status}"`)
      .join('\n');
    const blob = new Blob([header + rows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'neoguardian-demo-records.csv';
    a.click();
    URL.revokeObjectURL(url);
    addLog('Exported synthetic demo records to CSV.', 'info');
  });

  renderRecords();
})();
