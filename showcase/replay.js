/* global document:readonly, window:readonly, location:readonly, Blob:readonly, URL:readonly, setTimeout:readonly */
'use strict';

function scenario() {
  const goal = 4;
  const samples = [65, 1860, 5042, null, 310, 92, 84, 79, 73];
  let opened = null;
  let checks = 0;
  let peak = 0;
  return samples.map((ms, index) => {
    const second = index * 15;
    if (ms !== null) peak = Math.max(peak, ms);
    if (ms !== null && ms > 200 && opened === null) opened = second;
    if (opened !== null && ms !== null) checks = ms <= 200 ? checks + 1 : 0;
    const resolved = checks === goal;
    const status = opened === null ? 'Healthy' : resolved ? 'Resolved' : checks ? 'Recovering' : 'Open';
    const [stage, evidence] = [
      ['Normal checkout', 'The database responds in 65 ms. In this example, a healthy check requires a response within 200 ms.'],
      ['Latency jumps', 'Orders spends most of its time waiting for MongoDB. The gateway sees the delay too. One slow dependency can affect the entire path.'],
      ['Isolate the bottleneck', 'MongoDB accounts for 5,042 ms of the 5,100 ms checkout. That points to the database path. The timing alone cannot tell us why it slowed down.'],
      ['No sample arrived', 'The incident stays open. A missing observation provides no evidence of recovery. Check the next dependency probe.'],
      ['Still above threshold', 'Latency fell to 310 ms. The simulated probe still exceeds 200 ms, so recovery has yet to begin.'],
      ['First healthy check', 'The database is responding within the target again. One good result could be temporary. Three more checks are required.'],
      ['Check the trend', 'A second healthy response supports recovery. The incident remains open until the fourth check.'],
      ['One check remaining', 'Three observed responses met the target. The next check will determine whether the incident can close.'],
      ['Recovery verified', 'Four consecutive healthy observations closed the simulated incident. Review the peak, evidence gap and recovery time in the report.'],
    ][index];
    return { second, ms, opened, checks, goal, status, stage, evidence, peak, resolved };
  });
}

function initReplay() {
  const steps = scenario();
  const el = (id) => document.getElementById(id);
  const links = document.querySelectorAll('nav a');
  const format = (ms) => ms === null ? '—' : ms.toLocaleString('en-US') + ' ms';
  let current = 2;
  function route() {
    const target = ['#report', '#architecture'].includes(location.hash) ? location.hash : '#replay';
    for (const link of links) {
      el(link.hash.slice(1)).hidden = link.hash !== target;
      if (link.hash === target) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    window.scrollTo(0, 0);
  }
  function report() {
    const s = steps[current];
    return [
      ['Status', s.status],
      ['Elapsed', s.second + ' s since replay start'],
      ['Peak database latency', format(s.peak)],
      ['Latest database latency', s.ms === null ? 'No sample' : format(s.ms)],
      ['Missing samples', String(steps.slice(0, current + 1).filter((row) => row.ms === null).length)],
      ['Healthy checks', s.checks + ' of ' + s.goal + ' at or below 200 ms after the alert'],
      ['Incident duration', s.opened === null ? 'No alert' : (s.second - s.opened) + (s.resolved ? ' s' : ' s so far')],
      ['Evidence', s.evidence],
    ];
  }
  function render() {
    const s = steps[current];
    el('clock').textContent = 'T + ' + s.second + ' s';
    el('gateway').textContent = format(s.ms === null ? null : s.ms + 58);
    el('orders').textContent = format(s.ms === null ? null : s.ms + 36);
    el('mongo').textContent = format(s.ms);
    el('database').classList.toggle('alarm', s.ms > 200);
    el('status').textContent = s.status;
    el('status').className = 'badge' + (s.status === 'Open' ? ' alarm' : s.status === 'Recovering' ? ' waiting' : '');
    el('stage').textContent = s.stage;
    el('evidence').textContent = s.evidence;
    el('count').textContent = s.checks + '/' + s.goal;
    document.querySelectorAll('#segments i').forEach((segment, i) => segment.classList.toggle('done', i < s.checks));
    el('back').disabled = current === 0;
    el('next').textContent = s.resolved ? 'Read report' : current === 0 ? 'Inject slowdown' : 'Next sample';
    el('points').replaceChildren();
    el('samples').replaceChildren();
    let line = '';
    let area = '';
    let start = null;
    let last = 0;
    for (const [i, row] of steps.slice(0, current + 1).entries()) {
      const x = 54 + i * 526 / (steps.length - 1);
      const tr = el('samples').insertRow();
      tr.insertCell().textContent = row.second + ' s';
      tr.insertCell().textContent = format(row.ms);
      tr.insertCell().textContent = row.ms === null ? 'Missing' : row.ms > 200 ? 'Slow' : 'Healthy';
      if (row.ms === null) {
        if (start !== null) area += 'L' + last + ' 190H' + start + 'Z';
        start = null;
        continue;
      }
      const y = 190 - 170 * row.ms / 5000;
      const point = (start === null ? 'M' : 'L') + x + ' ' + y;
      line += point;
      area += point;
      if (start === null) start = x;
      last = x;
      const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      dot.setAttribute('cx', String(x));
      dot.setAttribute('cy', String(y));
      dot.setAttribute('r', i === current ? '6' : '4');
      dot.setAttribute('fill', row.ms > 200 ? '#ff987e' : '#69e8d4');
      el('points').append(dot);
    }
    if (start !== null) area += 'L' + last + ' 190H' + start + 'Z';
    el('area').setAttribute('d', area);
    el('line').setAttribute('d', line);
    el('summary').replaceChildren();
    for (const [name, value] of report()) {
      const term = document.createElement('dt');
      const detail = document.createElement('dd');
      term.textContent = name;
      detail.textContent = value;
      el('summary').append(term, detail);
    }
  }
  el('save').onclick = () => {
    const text = ['Sentinel AI · Simulated checkout incident 024', '', ...report().map(([k, v]) => k + ' — ' + v)].join('\n');
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
    link.download = 'sentinel-simulation-024.txt';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };
  el('restart').onclick = () => { current = 0; render(); };
  el('back').onclick = () => { current = Math.max(0, current - 1); render(); };
  el('next').onclick = () => {
    if (current === steps.length - 1) location.hash = 'report';
    else { current++; render(); }
  };
  window.addEventListener('hashchange', route);
  render();
  route();
}

initReplay();
