// Лаконичные интерактивные SVG-графики (без тяжёлых библиотек, с плавным touch-scrubbing)
import { formatDateShort } from './analytics.js';
import { formatWeight } from './catalog.js';

export function renderLineChart(container, points, { unit = 'kg', metric = 'weight', onSelect } = {}) {
  container.innerHTML = '';
  if (!points || points.length === 0) {
    container.innerHTML = '<div class="page-meta">Недостаточно данных для графика</div>';
    return;
  }

  const W = 680;
  const H = 220;
  const padL = 12;
  const padR = 12;
  const padT = 24;
  const padB = 34;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;

  const vals = points.map(p => p.value);
  const rawMin = Math.min(...vals);
  const rawMax = Math.max(...vals);
  const span = rawMax - rawMin || Math.max(1, rawMax * 0.2);
  const minV = Math.max(0, rawMin - span * 0.16);
  const maxV = rawMax + span * 0.14;

  const coords = points.map((p, i) => {
    const x = points.length === 1
      ? padL + innerW / 2
      : padL + (i / (points.length - 1)) * innerW;
    const y = padT + innerH - ((p.value - minV) / (maxV - minV || 1)) * innerH;
    return { ...p, x, y, i };
  });

  // Определяем цвет тренда (рост -> зелёный, стабильно -> чёрный, спад -> красный)
  const firstVal = vals[0];
  const lastVal = vals[vals.length - 1];
  const trendClass = vals.length > 1
    ? (lastVal > firstVal ? 'is-ok' : lastVal < firstVal ? 'is-bad' : '')
    : '';
  const strokeColor = trendClass === 'is-ok' ? '#2BB24C' : trendClass === 'is-bad' ? '#E5254B' : '#0A0A0A';

  // Плавная кубическая линия (Catmull-Rom -> Bezier, но без перехлёста по Y)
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

  // Индекс пикового значения (максимума)
  let peakIdx = 0;
  coords.forEach((c, i) => { if (c.value >= coords[peakIdx].value) peakIdx = i; });

  // Подписи по оси X: максимум 3 (первая, середина, последняя — правило 1-2-3 без шума)
  const xLabelsIdx = coords.length <= 2
    ? coords.map((_, i) => i)
    : [0, Math.floor((coords.length - 1) / 2), coords.length - 1];

  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('class', 'chart-svg');

  // Минималистичная базовая линия внизу
  const baseLine = document.createElementNS(svgNS, 'line');
  baseLine.setAttribute('x1', padL);
  baseLine.setAttribute('x2', W - padR);
  baseLine.setAttribute('y1', H - padB);
  baseLine.setAttribute('y2', H - padB);
  baseLine.setAttribute('stroke', 'rgba(10,10,10,0.08)');
  baseLine.setAttribute('stroke-width', '1');
  svg.appendChild(baseLine);

  // Вертикальная линия-визир для интерактивного скраббинга
  const crosshair = document.createElementNS(svgNS, 'line');
  crosshair.setAttribute('y1', padT - 6);
  crosshair.setAttribute('y2', H - padB);
  crosshair.setAttribute('stroke', 'rgba(10,10,10,0.16)');
  crosshair.setAttribute('stroke-width', '1.5');
  crosshair.setAttribute('stroke-dasharray', '4 4');
  crosshair.style.opacity = '0';
  svg.appendChild(crosshair);

  // Главная кривая
  if (coords.length > 1) {
    const path = document.createElementNS(svgNS, 'path');
    path.setAttribute('d', pathD);
    path.setAttribute('class', `chart-line-path ${trendClass}`);
    svg.appendChild(path);
  }

  // Точки данных
  const dotEls = coords.map((c, i) => {
    const circle = document.createElementNS(svgNS, 'circle');
    circle.setAttribute('cx', c.x.toFixed(1));
    circle.setAttribute('cy', c.y.toFixed(1));
    circle.setAttribute('r', i === peakIdx || i === coords.length - 1 ? '5.5' : '3.5');
    circle.setAttribute('fill', i === peakIdx ? '#2BB24C' : strokeColor);
    circle.setAttribute('class', 'chart-dot');
    svg.appendChild(circle);
    return circle;
  });

  // Подписи дат по оси X (крупный читаемый шрифт на мобилке и десктопе)
  xLabelsIdx.forEach((idx, pos) => {
    const c = coords[idx];
    const txt = document.createElementNS(svgNS, 'text');
    txt.setAttribute('x', c.x.toFixed(1));
    txt.setAttribute('y', H - 6);
    txt.setAttribute('fill', '#6B6F76');
    txt.setAttribute('font-size', '24');
    txt.setAttribute('font-family', 'Geologica, system-ui, sans-serif');
    txt.setAttribute('text-anchor', pos === 0 ? 'start' : pos === xLabelsIdx.length - 1 ? 'end' : 'middle');
    txt.textContent = formatDateShort(c.date);
    svg.appendChild(txt);
  });

  container.appendChild(svg);

  // Интерактивное ведение пальцем / курсором по графику
  let activeIdx = coords.length - 1;

  function highlight(idx) {
    activeIdx = idx;
    const c = coords[idx];
    crosshair.setAttribute('x1', c.x.toFixed(1));
    crosshair.setAttribute('x2', c.x.toFixed(1));
    crosshair.style.opacity = '1';
    dotEls.forEach((el, i) => {
      el.setAttribute('r', i === idx ? '8' : i === peakIdx ? '5' : '3.5');
    });
    if (onSelect) onSelect(c);
  }

  function locateFromClientX(clientX) {
    const rect = svg.getBoundingClientRect();
    const relX = ((clientX - rect.left) / rect.width) * W;
    let best = 0;
    let minD = Infinity;
    coords.forEach((c, i) => {
      const d = Math.abs(c.x - relX);
      if (d < minD) { minD = d; best = i; }
    });
    if (best !== activeIdx || crosshair.style.opacity === '0') {
      highlight(best);
    }
  }

  svg.addEventListener('pointerdown', (e) => {
    locateFromClientX(e.clientX);
  });
  svg.addEventListener('pointermove', (e) => {
    if (e.buttons > 0 || e.pointerType === 'mouse') {
      locateFromClientX(e.clientX);
    }
  });
  svg.addEventListener('pointerleave', () => {
    crosshair.style.opacity = '0';
    dotEls.forEach((el, i) => {
      el.setAttribute('r', i === peakIdx || i === coords.length - 1 ? '5.5' : '3.5');
    });
    if (onSelect) onSelect(coords[coords.length - 1], true);
  });
}

// Лаконичный график ритма тренировок по месяцам (вертикальные плоские столбики)
export function renderMonthlyChart(container, months) {
  container.innerHTML = '';
  if (!months || months.length === 0) return;

  const maxCount = Math.max(1, ...months.map(m => m.count));
  const W = 680;
  const H = 196;
  const padT = 32;
  const padB = 38;
  const innerH = H - padT - padB;
  const gap = 10;
  const barW = (W - gap * (months.length - 1)) / months.length;

  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('class', 'chart-svg');

  months.forEach((m, i) => {
    const x = i * (barW + gap);
    const h = m.count === 0 ? 6 : Math.max(18, (m.count / maxCount) * innerH);
    const y = padT + (innerH - h);

    const rect = document.createElementNS(svgNS, 'rect');
    rect.setAttribute('x', x.toFixed(1));
    rect.setAttribute('y', y.toFixed(1));
    rect.setAttribute('width', barW.toFixed(1));
    rect.setAttribute('height', h.toFixed(1));
    rect.setAttribute('rx', '7');
    rect.setAttribute('fill', m.count === 0 ? 'rgba(10,10,10,0.06)' : m.count === maxCount ? '#2BB24C' : '#0A0A0A');
    svg.appendChild(rect);

    if (m.count > 0) {
      const valTxt = document.createElementNS(svgNS, 'text');
      valTxt.setAttribute('x', (x + barW / 2).toFixed(1));
      valTxt.setAttribute('y', (y - 9).toFixed(1));
      valTxt.setAttribute('text-anchor', 'middle');
      valTxt.setAttribute('fill', m.count === maxCount ? '#1A7F37' : '#0A0A0A');
      valTxt.setAttribute('font-size', '24');
      valTxt.setAttribute('font-weight', '600');
      valTxt.setAttribute('font-family', 'Geologica, system-ui, sans-serif');
      valTxt.textContent = String(m.count);
      svg.appendChild(valTxt);
    }

    const lbl = document.createElementNS(svgNS, 'text');
    lbl.setAttribute('x', (x + barW / 2).toFixed(1));
    lbl.setAttribute('y', H - 8);
    lbl.setAttribute('text-anchor', 'middle');
    lbl.setAttribute('fill', '#6B6F76');
    lbl.setAttribute('font-size', '22');
    lbl.setAttribute('font-family', 'Geologica, system-ui, sans-serif');
    lbl.textContent = m.label;
    svg.appendChild(lbl);
  });

  container.appendChild(svg);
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
