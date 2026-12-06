import React from 'react';

export interface GeometryConfig {
  geometryType?: 'TRIANGLE' | 'CIRCLE' | 'POLYGON' | 'COORDINATE';
  bhLength?: number;
  chLength?: number;
  radius?: number;
  chordDist?: number;
  widthA?: number;
  widthB?: number;
  heightH?: number;
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
  targetUnknown?: string;
  expectedAnswer?: string;
  proofGuidelines?: string;
}

export interface GeometryMetrics {
  formula: string;
  summaryText: string;
  numericValue: number;
  unit: string;
}

export function computeGeometryMetrics(cfg: GeometryConfig = {}): GeometryMetrics {
  const gType = cfg.geometryType || 'TRIANGLE';

  if (gType === 'CIRCLE') {
    const R = Math.max(2, Number(cfg.radius) || 5);
    const d = Math.min(R - 0.1, Math.max(0.5, Number(cfg.chordDist) || 3));
    const halfChord = Math.sqrt(Math.max(0.01, R * R - d * d));
    const chordAB = 2 * halfChord;
    return {
      formula: `AB = 2·√(R² − d²) = 2·√(${R}² − ${d}²) = ${chordAB.toFixed(2)} cm`,
      summaryText: `AB = ${chordAB.toFixed(2)} cm`,
      numericValue: Number(chordAB.toFixed(2)),
      unit: 'cm'
    };
  }

  if (gType === 'POLYGON') {
    const a = Math.max(1, Number(cfg.widthA) || 6);
    const b = Math.max(1, Number(cfg.widthB) || 10);
    const h = Math.max(1, Number(cfg.heightH) || 4);
    const area = ((a + b) * h) / 2;
    return {
      formula: `S = ((a + b) · h) / 2 = ((${a} + ${b}) · ${h}) / 2 = ${area.toFixed(2)} cm²`,
      summaryText: `S = ${area.toFixed(2)} cm²`,
      numericValue: Number(area.toFixed(2)),
      unit: 'cm²'
    };
  }

  if (gType === 'COORDINATE') {
    const x1 = Number(cfg.x1 ?? 1);
    const y1 = Number(cfg.y1 ?? 2);
    const x2 = Number(cfg.x2 ?? 5);
    const y2 = Number(cfg.y2 ?? 5);
    const dist = Math.sqrt((x2 - x1) ** 2 + (y2 - y1) ** 2);
    return {
      formula: `AB = √((${x2}−${x1})² + (${y2}−${y1})²) = ${dist.toFixed(2)}`,
      summaryText: `AB = ${dist.toFixed(2)}`,
      numericValue: Number(dist.toFixed(2)),
      unit: ''
    };
  }

  // Mặc định: TRIANGLE (Tam giác vuông ABC tại A, đường cao AH)
  const bh = Math.max(1, Number(cfg.bhLength) || 4);
  const ch = Math.max(1, Number(cfg.chLength) || 9);
  const ah = Math.sqrt(bh * ch);
  const angleB = (Math.atan(ah / bh) * 180) / Math.PI;
  return {
    formula: `AH² = BH · CH = ${bh} · ${ch} = ${(bh * ch).toFixed(1)} ⇒ AH = ${ah.toFixed(2)} cm | ∠B ≈ ${angleB.toFixed(1)}°`,
    summaryText: `AH = ${ah.toFixed(2)} cm; α ≈ ${angleB.toFixed(1)}°`,
    numericValue: Number(ah.toFixed(2)),
    unit: 'cm'
  };
}

interface GeometryDiagramCanvasProps {
  config?: GeometryConfig | null;
  hideSolution?: boolean;
  className?: string;
}

export const GeometryDiagramCanvas: React.FC<GeometryDiagramCanvasProps> = ({
  config,
  hideSolution = false,
  className = ''
}) => {
  const cfg: GeometryConfig = config || { geometryType: 'TRIANGLE', bhLength: 4, chLength: 9 };
  const gType = cfg.geometryType || 'TRIANGLE';
  const metrics = computeGeometryMetrics(cfg);

  const renderSvg = () => {
    if (gType === 'CIRCLE') {
      const R = Math.max(2, Number(cfg.radius) || 5);
      const d = Math.min(R - 0.1, Math.max(0.5, Number(cfg.chordDist) || 3));
      const cx = 260;
      const cy = 110;
      const pxR = 78;
      const pxD = (d / R) * pxR;
      const pxHalf = Math.sqrt(Math.max(1, pxR * pxR - pxD * pxD));
      const chordY = cy + pxD;
      const ax = cx - pxHalf;
      const bx = cx + pxHalf;

      return (
        <svg className="w-full h-full max-w-md select-none" viewBox="0 0 520 220" role="img" aria-label="Sơ đồ hình học đường tròn">
          <defs>
            <pattern id="geom_grid_circle" width="20" height="20" patternUnits="userSpaceOnUse">
              <circle cx="2" cy="2" r="1" fill="#3f3f46" opacity="0.4" />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#geom_grid_circle)" />
          <circle cx={cx} cy={cy} r={pxR} fill="rgba(56, 189, 248, 0.08)" stroke="#38bdf8" strokeWidth="2.5" />
          {/* Bán kính OA */}
          <line x1={cx} y1={cy} x2={ax} y2={chordY} stroke="#818cf8" strokeWidth="2" />
          {/* Dây cung AB */}
          <line x1={ax} y1={chordY} x2={bx} y2={chordY} stroke="#f59e0b" strokeWidth="2.8" />
          {/* Khoảng cách OM */}
          <line x1={cx} y1={cy} x2={cx} y2={chordY} stroke="#ef4444" strokeWidth="2" strokeDasharray="4,4" />
          <rect x={cx} y={chordY - 11} width="11" height="11" fill="none" stroke="#ef4444" strokeWidth="1.5" />

          <circle cx={cx} cy={cy} r="4" fill="#38bdf8" />
          <circle cx={ax} cy={chordY} r="4" fill="#f59e0b" />
          <circle cx={bx} cy={chordY} r="4" fill="#f59e0b" />
          <circle cx={cx} cy={chordY} r="4" fill="#ef4444" />

          <text x={cx - 5} y={cy - 10} fill="#f8fafc" fontSize="13" fontWeight="700">O</text>
          <text x={ax - 16} y={chordY + 14} fill="#f8fafc" fontSize="13" fontWeight="700">A</text>
          <text x={bx + 8} y={chordY + 14} fill="#f8fafc" fontSize="13" fontWeight="700">B</text>
          <text x={cx - 5} y={chordY + 18} fill="#ef4444" fontSize="12" fontWeight="700">M</text>

          <text x={(cx + ax) / 2 - 22} y={(cy + chordY) / 2 - 4} fill="#a5b4fc" fontSize="11" fontWeight="600">
            R = {R} cm
          </text>
          <text x={cx + 8} y={(cy + chordY) / 2 + 4} fill="#fca5a5" fontSize="11" fontWeight="600">
            d = {d} cm
          </text>
          <rect x={cx - 60} y="192" width="120" height="20" rx="4" fill="#451a03" />
          <text x={cx} y="206" textAnchor="middle" fill="#fde68a" fontSize="11" fontWeight="700">
            {hideSolution ? 'AB = x = ?' : `AB = ${metrics.numericValue} cm`}
          </text>
        </svg>
      );
    }

    if (gType === 'POLYGON') {
      const a = Math.max(1, Number(cfg.widthA) || 6);
      const b = Math.max(1, Number(cfg.widthB) || 10);
      const h = Math.max(1, Number(cfg.heightH) || 4);
      const maxDim = Math.max(a, b, h * 1.5, 4);
      const scale = 280 / maxDim;
      const topW = Math.max(40, Math.min(340, a * scale));
      const botW = Math.max(60, Math.min(380, b * scale));
      const pxH = Math.max(45, Math.min(130, h * scale));
      const cx = 260;
      const botY = 172;
      const topY = botY - pxH;
      const x1 = cx - botW / 2;
      const x2 = cx + botW / 2;
      const x3 = cx + topW / 2;
      const x4 = cx - topW / 2;
      const hx = Math.max(x1 + 20, x4);

      return (
        <svg className="w-full h-full max-w-md select-none" viewBox="0 0 520 220" role="img" aria-label="Sơ đồ đa giác hình thang">
          <defs>
            <pattern id="geom_grid_poly" width="20" height="20" patternUnits="userSpaceOnUse">
              <circle cx="2" cy="2" r="1" fill="#3f3f46" opacity="0.4" />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#geom_grid_poly)" />
          <polygon
            points={`${x1},${botY} ${x2},${botY} ${x3},${topY} ${x4},${topY}`}
            fill="rgba(16, 185, 129, 0.1)"
            stroke="#34d399"
            strokeWidth="2.5"
          />
          <line x1={hx} y1={topY} x2={hx} y2={botY} stroke="#ef4444" strokeWidth="2" strokeDasharray="4,4" />
          <rect x={hx} y={botY - 12} width="12" height="12" fill="none" stroke="#ef4444" strokeWidth="1.5" />

          <text x={cx} y={topY - 8} textAnchor="middle" fill="#6ee7b7" fontSize="11" fontWeight="700">a = {a} cm</text>
          <text x={cx} y={botY + 18} textAnchor="middle" fill="#6ee7b7" fontSize="11" fontWeight="700">b = {b} cm</text>
          <text x={hx + 16} y={(topY + botY) / 2} fill="#fca5a5" fontSize="11" fontWeight="700">h = {h} cm</text>

          <rect x={cx - 65} y={(topY + botY) / 2 - 12} width="130" height="22" rx="4" fill="#064e3b" />
          <text x={cx} y={(topY + botY) / 2 + 3} textAnchor="middle" fill="#a7f3d0" fontSize="11" fontWeight="700">
            {hideSolution ? 'S = x = ?' : `S = ${metrics.numericValue} cm²`}
          </text>
        </svg>
      );
    }

    if (gType === 'COORDINATE') {
      const x1 = Number(cfg.x1 ?? 1);
      const y1 = Number(cfg.y1 ?? 2);
      const x2 = Number(cfg.x2 ?? 5);
      const y2 = Number(cfg.y2 ?? 5);
      const maxCoord = Math.max(6, Math.abs(x1), Math.abs(y1), Math.abs(x2), Math.abs(y2)) + 1;
      const ox = 260;
      const oy = 115;
      const unitX = 200 / maxCoord;
      const unitY = 90 / maxCoord;
      const px1 = ox + x1 * unitX;
      const py1 = oy - y1 * unitY;
      const px2 = ox + x2 * unitX;
      const py2 = oy - y2 * unitY;

      return (
        <svg className="w-full h-full max-w-md select-none" viewBox="0 0 520 220" role="img" aria-label="Hệ trục tọa độ Oxy">
          <defs>
            <pattern id="geom_grid_coord" width="20" height="20" patternUnits="userSpaceOnUse">
              <path d="M 20 0 L 0 0 0 20" fill="none" stroke="#334155" strokeWidth="0.6" />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#geom_grid_coord)" />
          {/* Trục Ox & Oy */}
          <line x1="30" y1={oy} x2="490" y2={oy} stroke="#64748b" strokeWidth="1.5" />
          <line x1={ox} y1="15" x2={ox} y2="205" stroke="#64748b" strokeWidth="1.5" />
          <text x="495" y={oy + 4} fill="#94a3b8" fontSize="11" fontWeight="700">x</text>
          <text x={ox + 6} y="20" fill="#94a3b8" fontSize="11" fontWeight="700">y</text>
          <text x={ox - 12} y={oy + 13} fill="#94a3b8" fontSize="10">O</text>

          {/* Đường nối A và B */}
          <line x1={px1} y1={py1} x2={px2} y2={py2} stroke="#38bdf8" strokeWidth="2.5" />
          <line x1={px1} y1={py1} x2={px1} y2={oy} stroke="#475569" strokeDasharray="3,3" strokeWidth="1" />
          <line x1={px2} y1={py2} x2={px2} y2={oy} stroke="#475569" strokeDasharray="3,3" strokeWidth="1" />

          <circle cx={px1} cy={py1} r="4.5" fill="#f59e0b" />
          <circle cx={px2} cy={py2} r="4.5" fill="#10b981" />
          <text x={px1 + 6} y={py1 - 6} fill="#fde68a" fontSize="11" fontWeight="700">A({x1},{y1})</text>
          <text x={px2 + 6} y={py2 - 6} fill="#a7f3d0" fontSize="11" fontWeight="700">B({x2},{y2})</text>

          <rect x="195" y="188" width="130" height="20" rx="4" fill="#0f172a" stroke="#38bdf8" strokeWidth="1" />
          <text x="260" y="202" textAnchor="middle" fill="#7dd3fc" fontSize="11" fontWeight="700">
            {hideSolution ? 'AB = x = ?' : `AB = ${metrics.numericValue}`}
          </text>
        </svg>
      );
    }

    // Mặc định: TRIANGLE (Tam giác vuông ABC đường cao AH co giãn tỷ lệ thực)
    const bh = Math.max(1, Number(cfg.bhLength) || 4);
    const ch = Math.max(1, Number(cfg.chLength) || 9);
    const ah = Math.sqrt(bh * ch);
    const bc = bh + ch;

    const maxSpanW = 410;
    const maxSpanH = 125;
    const scale = Math.min(maxSpanW / bc, maxSpanH / Math.max(ah, 0.5));

    const bx = 55;
    const by = 170;
    const hx = bx + bh * scale;
    const cx = bx + bc * scale;
    const ax = hx;
    const ay = by - ah * scale;

    return (
      <svg className="w-full h-full max-w-md select-none" viewBox="0 0 520 220" role="img" aria-label="Sơ đồ tam giác vuông đường cao AH">
        <defs>
          <pattern id="geom_grid_tri" width="20" height="20" patternUnits="userSpaceOnUse">
            <circle cx="2" cy="2" r="1" fill="#3f3f46" opacity="0.4" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#geom_grid_tri)" />
        <polygon points={`${bx},${by} ${cx},${by} ${ax},${ay}`} fill="rgba(99, 102, 241, 0.1)" stroke="#6366f1" strokeWidth="2.5" />
        <line x1={ax} y1={ay} x2={hx} y2={by} stroke="#ef4444" strokeDasharray="4,4" strokeWidth="2" />
        <rect x={hx} y={by - 12} width="12" height="12" fill="none" stroke="#ef4444" strokeWidth="1.5" />

        <circle cx={bx} cy={by} r="4" fill="#6366f1" />
        <circle cx={cx} cy={by} r="4" fill="#6366f1" />
        <circle cx={ax} cy={ay} r="4" fill="#6366f1" />
        <circle cx={hx} cy={by} r="4" fill="#ef4444" />

        <text x={bx - 14} y={by + 16} fill="#f4f4f5" fontSize="13" fontWeight="700">B</text>
        <text x={cx + 8} y={by + 16} fill="#f4f4f5" fontSize="13" fontWeight="700">C</text>
        <text x={ax - 4} y={ay - 10} fill="#f4f4f5" fontSize="13" fontWeight="700">A</text>
        <text x={hx - 4} y={by + 18} fill="#ef4444" fontSize="13" fontWeight="700">H</text>

        <text x={(bx + hx) / 2} y={by + 16} textAnchor="middle" fill="#38bdf8" fontSize="11" fontWeight="600">
          BH = {bh} cm
        </text>
        <text x={(hx + cx) / 2} y={by + 16} textAnchor="middle" fill="#38bdf8" fontSize="11" fontWeight="600">
          CH = {ch} cm
        </text>

        <rect x={Math.min(390, hx + 8)} y={(ay + by) / 2 - 10} width="124" height="20" rx="4" fill="#450a0a" />
        <text x={Math.min(390, hx + 8) + 62} y={(ay + by) / 2 + 4} textAnchor="middle" fill="#fca5a5" fontSize="11" fontWeight="700">
          {hideSolution ? 'x = AH = ?' : `x = AH = ${ah.toFixed(1)} cm`}
        </text>
      </svg>
    );
  };

  return (
    <div className={`space-y-2 ${className}`}>
      <div className="w-full h-52 bg-slate-900 dark:bg-slate-950 rounded-lg border border-[var(--color-rule)] flex items-center justify-center relative overflow-hidden">
        {renderSvg()}
      </div>
      {!hideSolution ? (
        <div className="p-2.5 bg-[var(--color-paper-2)] rounded-lg border border-[var(--color-rule)] text-xs text-[var(--color-ink)] space-y-1">
          <span className="font-bold text-indigo-700 dark:text-indigo-300">Công thức tự động liên kết:</span>
          <p className="font-mono text-[11px] text-[var(--color-ink-2)]">{metrics.formula}</p>
        </div>
      ) : (
        <div className="px-3 py-1.5 bg-indigo-500/10 rounded-lg border border-indigo-500/25 text-[11px] text-indigo-800 dark:text-indigo-300 font-medium">
          Cần tìm: <b>{cfg.targetUnknown || 'x'}</b> (Quan sát hình vẽ và dữ kiện để tính kết quả chính xác)
        </div>
      )}
    </div>
  );
};
