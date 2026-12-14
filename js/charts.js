// Графики в стиле Apple Health / Swift Charts: плавная кривая + мягкая заливка + стабильный выбор точки
import { formatDateShort } from './analytics.js';
import { formatWeight } from './catalog.js';

export function renderLineChart(container, points, { unit = 'kg', metric = 'weight', onSelect } = {}) {
  container.innerHTML = '';
  if (!points || points.length === 0) {
    container.innerHTML = '<div class="page-meta">Пока нет данных для графика</div>';
    return;
  }

  const W = 680;
  const H = 236;
  const padL = 16;
  const padR = 16;
  const padT = 26;
  const padB = 40;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;

  const vals = points.map(p => p.value);
  const rawMin = Math.min(...vals);
  const rawMax = Math.max(...vals);
  const span = rawMax - rawMin || Math.max(1, rawMax * 0.25);
  const minV = Math.max(0, rawMin - span * 0.22);
  const maxV = rawMax + span * 0.16;

  const coords = points.map((p, i) => {
    const x = points.length === 1
      ? padL + innerW / 2
      : padL + (i / (points.length - 1)) * innerW;
    const y = padT + innerH - ((p.value - minV) / (maxV - minV || 1)) * innerH;
    return { ...p, x, y, i };
  });

  const isUp = vals.length > 1 && vals[vals.length - 1] >= vals[0];
  const strokeColor = isUp ? '#2BB24C' : '#0A0A0A';
  const fillTint = isUp ? 'rgba(43, 178, 76, 0.08)' : 'rgba(10, 10, 10, 0.05)';

  let pathD = '';
  coords.forEach((c, idx) => {
    if (idx === 0) {
      pathD += `M ${c.x.toFixed(1)} ${c.y.toFixed(1)}`;
    } else {
      const prev = coords[idx - 1];
      const cx = ((prev.x + c.x) / 2).toFixed(1);
      pathD += ` C ${cx} ${prev.y.toFixed(1)}, ${cx} ${c.y.toFixed(1)}, ${c.x.toFixed(1)} ${c.y.toFixed(1)}`;
    }
  });

  const baseY = H - padB;
  const areaD = coords.length > 1
    ? `${pathD} L ${coords[coords.length - 1].x.toFixed(1)} ${baseY} L ${coords[0].x.toFixed(1)} ${baseY} Z`
    : '';

  let peakIdx = 0;
  coords.forEach((c, i) => { if (c.value >= coords[peakIdx].value) peakIdx = i; });

  const xLabelsIdx = coords.length <= 2
    ? coords.map((_, i) => i)
    : [0, Math.floor((coords.length - 1) / 2), coords.length - 1];

  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('class', 'chart-svg');
  svg.style.touchAction = 'none';

  // Область захвата касаний
  const hitArea = document.createElementNS(svgNS, 'rect');
  hitArea.setAttribute('x', '0');
  hitArea.setAttribute('y', '0');
  hitArea.setAttribute('width', String(W));
  hitArea.setAttribute('height', String(H));
  hitArea.setAttribute('fill', 'transparent');
  svg.appendChild(hitArea);

  // Мягкая горизонтальная линия середины и низа (максимально деликатно)
  const midY = (padT + baseY) / 2;
  [midY, baseY].forEach((yPos) => {
    const ln = document.createElementNS(svgNS, 'line');
    ln.setAttribute('x1', String(padL));
    ln.setAttribute('x2', String(W - padR));
    ln.setAttribute('y1', yPos.toFixed(1));
    ln.setAttribute('y2', yPos.toFixed(1));
    ln.setAttribute('stroke', 'rgba(10,10,10,0.06)');
    ln.setAttribute('stroke-width', '1');
    svg.appendChild(ln);
  });

  // Мягкая плоская подложка под кривой (делает график объёмно-читаемым без градиентов!)
  if (areaD) {
    const area = document.createElementNS(svgNS, 'path');
    area.setAttribute('d', areaD);
    area.setAttribute('fill', fillTint);
    area.style.pointerEvents = 'none';
    svg.appendChild(area);
  }

  // Вертикальная линия выбранной точки
  const crosshair = document.createElementNS(svgNS, 'line');
  crosshair.setAttribute('y1', String(padT - 8));
  crosshair.setAttribute('y2', String(baseY));
  crosshair.setAttribute('stroke', 'rgba(10,10,10,0.16)');
  crosshair.setAttribute('stroke-width', '1.5');
  crosshair.setAttribute('stroke-dasharray', '4 4');
  crosshair.style.pointerEvents = 'none';
  svg.appendChild(crosshair);

  // Кривая
  if (coords.length > 1) {
    const path = document.createElementNS(svgNS, 'path');
    path.setAttribute('d', pathD);
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', strokeColor);
    path.setAttribute('stroke-width', '3.2');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    path.setAttribute('class', 'chart-line-path');
    path.style.pointerEvents = 'none';
    svg.appendChild(path);
  }

  // Небольшие точки данных
  coords.forEach((c, i) => {
    const dot = document.createElementNS(svgNS, 'circle');
    dot.setAttribute('cx', c.x.toFixed(1));
    dot.setAttribute('cy', c.y.toFixed(1));
    dot.setAttribute('r', i === peakIdx ? '4.8' : '3.4');
    dot.setAttribute('fill', i === peakIdx ? '#2BB24C' : strokeColor);
    dot.style.pointerEvents = 'none';
    svg.appendChild(dot);
  });

  // Выделение активной точки
  const activeRing = document.createElementNS(svgNS, 'circle');
  activeRing.setAttribute('r', '13');
  activeRing.style.pointerEvents = 'none';
  svg.appendChild(activeRing);

  const activeDot = document.createElementNS(svgNS, 'circle');
  activeDot.setAttribute('r', '6');
  activeDot.setAttribute('stroke', '#FFFFFF');
  activeDot.setAttribute('stroke-width', '2.5');
  activeDot.style.pointerEvents = 'none';
  svg.appendChild(activeDot);

  // Даты по оси X
  xLabelsIdx.forEach((idx, pos) => {
    const c = coords[idx];
    const txt = document.createElementNS(svgNS, 'text');
    txt.setAttribute('x', c.x.toFixed(1));
    txt.setAttribute('y', String(H - 8));
    txt.setAttribute('fill', '#71767E');
    txt.setAttribute('font-size', '22');
    txt.setAttribute('font-family', 'Geologica, system-ui, sans-serif');
    txt.setAttribute('text-anchor', pos === 0 ? 'start' : pos === xLabelsIdx.length - 1 ? 'end' : 'middle');
    txt.style.pointerEvents = 'none';
    txt.textContent = formatDateShort(c.date);
    svg.appendChild(txt);
  });

  container.appendChild(svg);

  let selectedIdx = coords.length - 1;
  let isDragging = false;

  function selectIndex(idx, notify = true) {
    selectedIdx = idx;
    const c = coords[idx];
    const isPeak = idx === peakIdx;
    crosshair.setAttribute('x1', c.x.toFixed(1));
    crosshair.setAttribute('x2', c.x.toFixed(1));
    activeRing.setAttribute('cx', c.x.toFixed(1));
    activeRing.setAttribute('cy', c.y.toFixed(1));
    activeRing.setAttribute('fill', isPeak ? 'rgba(43, 178, 76, 0.22)' : 'rgba(10, 10, 10, 0.11)');
    activeDot.setAttribute('cx', c.x.toFixed(1));
    activeDot.setAttribute('cy', c.y.toFixed(1));
    activeDot.setAttribute('fill', isPeak ? '#2BB24C' : '#0A0A0A');
    if (notify && onSelect) onSelect(c);
  }

  selectIndex(selectedIdx, false);

  function nearestIndex(clientX) {
    const rect = svg.getBoundingClientRect();
    if (!rect.width) return selectedIdx;
    const relX = Math.max(0, Math.min(W, ((clientX - rect.left) / rect.width) * W));
    let best = 0;
    let minD = Infinity;
    for (let i = 0; i < coords.length; i++) {
      const d = Math.abs(coords[i].x - relX);
      if (d < minD) { minD = d; best = i; }
    }
    return best;
  }

  svg.addEventListener('pointerdown', (e) => {
    isDragging = true;
    try { svg.setPointerCapture(e.pointerId); } catch {}
    selectIndex(nearestIndex(e.clientX), true);
  });

  svg.addEventListener('pointermove', (e) => {
    if (!isDragging) return;
    const idx = nearestIndex(e.clientX);
    if (idx !== selectedIdx) selectIndex(idx, true);
  });

  const endDrag = (e) => {
    if (!isDragging) return;
    isDragging = false;
    try { svg.releasePointerCapture(e.pointerId); } catch {}
  };
  svg.addEventListener('pointerup', endDrag);
  svg.addEventListener('pointercancel', endDrag);
}

export function formatChartValue(point, unit, metric) {
  if (!point) return '—';
  if (metric === 'reps') return `${point.value} повт`;
  if (metric === 'volume') {
    if (unit === 'bw') return `${point.value} повт`;
    return `${point.value.toLocaleString('ru-RU')} ${unit === 'bl' ? 'бл·повт' : 'кг'}`;
  }
  return formatWeight(point.value, unit);
}
