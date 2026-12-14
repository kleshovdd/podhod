// Чистая симметричная анатомическая SVG-карта тела (Спереди и Сзади)
// Все координаты зеркальны относительно оси X = 100 (viewBox 0 0 200 360)

function muscleColor(info, isMuted, isSelected) {
  if (isMuted) return '#E8EBEF';
  if (!info || info.sets === 0) return isSelected ? '#C2C8D1' : '#D5D9E1';
  if (info.status === 'ok') return '#2BB24C';
  if (info.status === 'mid') return '#74D38D';
  return info.sets > 0 ? '#B5E8C2' : '#D5D9E1';
}

function muscleOpacity(id, selectedId) {
  if (!selectedId) return '1';
  return id === selectedId ? '1' : '0.28';
}

function mirror(leftPath) {
  // Простая отрисовка правой стороны через transform="translate(200, 0) scale(-1, 1)"
  return `<g transform="translate(200,0) scale(-1,1)">${leftPath}</g>`;
}

/**
 * Рендерит интерактивную SVG-карту тела (front | back)
 * @param {Object} opts
 * @param {'front'|'back'} opts.side
 * @param {Map<string, object>} opts.muscleMap - id -> muscleBalance entry
 * @param {Set<string>} opts.mutedSet
 * @param {string|null} opts.selectedId
 * @param {boolean} opts.mini - компактный режим для главного экрана
 */
export function buildBodySVG({
  side = 'front',
  muscleMap,
  mutedSet = new Set(),
  selectedId = null,
  mini = false,
}) {
  const fillOf = (id) => muscleColor(muscleMap.get(id), mutedSet.has(id), selectedId === id);
  const opOf = (id) => muscleOpacity(id, selectedId);
  const cls = (id) => `bm-region ${selectedId === id ? 'is-selected' : ''}`;
  const attr = (id) => mini
    ? `fill="${fillOf(id)}"`
    : `class="${cls(id)}" data-muscle="${id}" fill="${fillOf(id)}" style="opacity:${opOf(id)}"`;

  // Базовый атлетичный силуэт (чёткий, но спокойный контраст на #F5F6F8)
  const baseBody = `
    <g fill="#E4E7EC" style="pointer-events:none">
      <!-- Голова и шея -->
      <ellipse cx="100" cy="27" rx="14.5" ry="18"/>
      <path d="M 91 42 L 109 42 L 112 56 L 88 56 Z"/>
      <!-- Торс-подложка -->
      <path d="M 65 62 Q 100 54 135 62 L 128 158 Q 100 172 72 158 Z"/>
      <!-- Левое и правое предплечья + кисти -->
      <path d="M 46 116 Q 40 138 35 162 Q 33 172 38 175 Q 43 177 46 168 Q 52 145 58 122 Z"/>
      <path d="M 33 173 Q 29 183 34 191 Q 39 193 43 185 L 44 174 Z"/>
      ${mirror(`
        <path d="M 46 116 Q 40 138 35 162 Q 33 172 38 175 Q 43 177 46 168 Q 52 145 58 122 Z"/>
        <path d="M 33 173 Q 29 183 34 191 Q 39 193 43 185 L 44 174 Z"/>
      `)}
      <!-- Таз, колени и лодыжки -->
      <path d="M 73 158 L 127 158 L 124 186 Q 100 194 76 186 Z"/>
      <ellipse cx="83" cy="258" rx="10" ry="11"/>
      <ellipse cx="117" cy="258" rx="10" ry="11"/>
      <!-- Стопы -->
      <path d="M 76 330 Q 74 344 82 346 Q 90 346 89 332 Z"/>
      <path d="M 124 330 Q 126 344 118 346 Q 110 346 111 332 Z"/>
    </g>
  `;

  if (side === 'front') {
    const leftShoulder = `<path d="M 74 58 Q 56 60 51 74 Q 49 84 56 89 Q 66 84 72 71 Z"/>`;
    const leftChest = `<path d="M 98 66 Q 82 65 71 71 Q 67 84 72 95 Q 84 99 98 94 Z"/>`;
    const chestHit = `<rect x="70" y="65" width="60" height="34" fill="transparent"/>`;
    const leftBiceps = `<path d="M 55 91 Q 47 104 47 118 Q 53 122 61 116 Q 66 104 65 89 Z"/>`;
    const core = `
      <rect x="84" y="99" width="32" height="52" fill="transparent"/>
      <rect x="85" y="100" width="13.5" height="14" rx="4.5"/>
      <rect x="101.5" y="100" width="13.5" height="14" rx="4.5"/>
      <rect x="85.5" y="117" width="13" height="14" rx="4.5"/>
      <rect x="101.5" y="117" width="13" height="14" rx="4.5"/>
      <rect x="86.5" y="134" width="12" height="15" rx="4.5"/>
      <rect x="101.5" y="134" width="12" height="15" rx="4.5"/>
    `;
    const leftQuad = `
      <path d="M 73 176 Q 67 210 73 249 Q 84 254 94 246 Q 97 212 96 184 Z"/>
      <path d="M 74 268 Q 69 294 76 326 Q 85 330 89 324 Q 93 294 90 269 Z"/>
    `;

    return `
      <svg viewBox="0 0 200 356" class="bm-svg ${mini ? 'is-mini' : ''}" role="img" aria-label="Карта мышц спереди">
        ${baseBody}
        <g ${attr('shoulders')}>${leftShoulder}${mirror(leftShoulder)}</g>
        <g ${attr('chest')}>${chestHit}${leftChest}${mirror(leftChest)}</g>
        <g ${attr('biceps')}>${leftBiceps}${mirror(leftBiceps)}</g>
        <g ${attr('core')}>${core}</g>
        <g ${attr('legs')}>${leftQuad}${mirror(leftQuad)}</g>
      </svg>
    `;
  }

  // Сзади (Back view)
  const leftRearDelt = `<path d="M 75 58 Q 57 60 51 74 Q 50 84 57 88 Q 67 82 74 69 Z"/>`;
  const backMuscles = `
    <!-- Трапеции и верх спины -->
    <path d="M 100 50 L 77 61 Q 72 78 78 96 L 100 106 L 122 96 Q 128 78 123 61 Z"/>
    <!-- Широчайшие (V-силуэт) -->
    <path d="M 73 84 Q 68 106 76 130 L 97 126 L 97 107 Z"/>
    <path d="M 127 84 Q 132 106 124 130 L 103 126 L 103 107 Z"/>
    <!-- Поясница -->
    <path d="M 80 132 L 120 132 L 116 155 Q 100 160 84 155 Z"/>
  `;
  const leftTriceps = `<path d="M 55 90 Q 47 104 47 119 Q 54 123 62 115 Q 67 102 65 88 Z"/>`;
  const leftPostLeg = `
    <!-- Ягодица -->
    <path d="M 74 160 Q 70 176 76 190 Q 90 194 98 184 L 98 162 Z"/>
    <!-- Бицепс бедра -->
    <path d="M 74 194 Q 70 222 75 250 Q 85 253 94 246 Q 97 220 96 193 Z"/>
    <!-- Икра -->
    <path d="M 74 268 Q 68 292 76 326 Q 84 330 89 324 Q 94 292 90 268 Z"/>
  `;

  return `
    <svg viewBox="0 0 200 356" class="bm-svg ${mini ? 'is-mini' : ''}" role="img" aria-label="Карта мышц сзади">
      ${baseBody}
      <g ${attr('shoulders')}>${leftRearDelt}${mirror(leftRearDelt)}</g>
      <g ${attr('back')}>${backMuscles}</g>
      <g ${attr('triceps')}>${leftTriceps}${mirror(leftTriceps)}</g>
      <g ${attr('legs')}>${leftPostLeg}${mirror(leftPostLeg)}</g>
    </svg>
  `;
}
