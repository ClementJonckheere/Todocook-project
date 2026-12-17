"use client";

import { useState, type PointerEvent } from "react";
import { addDaysTo, axisTicks, daysBetween, formatKcal, formatKg, shortDate, weekLabel, type ProgressWeek, type WeighIn } from "@/lib/progress";

/** Zone de tracé commune : marges pour les graduations à gauche et les dates en bas */
const W = 340;
const H = 168;
const PAD = { left: 40, right: 10, top: 12, bottom: 24 };
const plotW = W - PAD.left - PAD.right;
const plotH = H - PAD.top - PAD.bottom;

const nf = (value: number) => value.toLocaleString("fr-FR");

/** Barre à extrémité arrondie (4 px) en haut, base droite sur l'axe */
const barPath = (cx: number, width: number, top: number, bottom: number) => {
  const r = Math.min(4, (bottom - top) / 2, width / 2);
  const l = cx - width / 2;
  const rt = cx + width / 2;
  return `M${l},${bottom} V${top + r} Q${l},${top} ${l + r},${top} H${rt - r} Q${rt},${top} ${rt},${top + r} V${bottom} Z`;
};

// Au doigt, l'info-bulle reste affichée après l'appui (pointerleave suit toujours le lever du doigt) ;
// à la souris, elle disparaît quand le pointeur quitte le graphique.

/** Position d'un pointeur dans le repère du viewBox */
const pointerX = (event: PointerEvent<SVGSVGElement>) => {
  const box = event.currentTarget.getBoundingClientRect();
  return ((event.clientX - box.left) / box.width) * W;
};

function Tooltip({ x, y, lines }: { x: number; y: number; lines: string[] }) {
  // Info-bulle en HTML au-dessus du graphique, positionnée en % pour suivre la largeur réelle
  return (
    <div
      role="status"
      className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-xl bg-ink px-3 py-2 text-xs text-white shadow-float dark:bg-gray-800"
      style={{ left: `${Math.min(80, Math.max(20, (x / W) * 100))}%`, top: `${(y / H) * 100}%`, marginTop: -8 }}
    >
      {lines.map((line, i) => (
        <div key={i} className={i === 0 ? "font-semibold" : "text-warm-300"}>{line}</div>
      ))}
    </div>
  );
}

/** Courbe des pesées sur la période (de `start` au dimanche de la semaine en cours). */
export function WeightChart({ weighIns, start, end }: { weighIns: WeighIn[]; start: string; end: string }) {
  const [active, setActive] = useState<number | null>(null);
  const span = Math.max(1, daysBetween(start, end));
  const axis = axisTicks(weighIns.map((w) => w.weight), 2);
  const x = (date: string) => PAD.left + (daysBetween(start, date) / span) * plotW;
  const y = (weight: number) => PAD.top + (1 - (weight - axis.min) / (axis.max - axis.min)) * plotH;
  const points = weighIns.map((w) => ({ ...w, px: x(w.date), py: y(w.weight) }));
  const path = points.map((p, i) => `${i ? "L" : "M"}${p.px.toFixed(1)},${p.py.toFixed(1)}`).join(" ");
  // Repères de dates : début de chaque mois ou d'une semaine sur deux, selon la durée
  const step = span > 70 ? 28 : 14;
  const dateTicks = Array.from({ length: Math.floor(span / step) + 1 }, (_, i) => addDaysTo(start, i * step));

  const nearest = (event: PointerEvent<SVGSVGElement>) => {
    if (!points.length) return;
    const px = pointerX(event);
    let best = 0;
    points.forEach((p, i) => { if (Math.abs(p.px - px) < Math.abs(points[best].px - px)) best = i; });
    setActive(best);
  };
  const shown = active === null ? null : points[active];

  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="block h-auto w-full touch-pan-y"
        role="img"
        aria-label={`Poids : ${weighIns.length} pesée${weighIns.length > 1 ? "s" : ""} sur la période`}
        onPointerMove={nearest}
        onPointerDown={nearest}
        onPointerLeave={(event) => { if (event.pointerType === "mouse") setActive(null); }}
      >
        {axis.ticks.map((tick) => (
          <g key={tick}>
            <line x1={PAD.left} x2={W - PAD.right} y1={y(tick)} y2={y(tick)} className="stroke-warm-200 dark:stroke-gray-800" strokeWidth={1} />
            <text x={PAD.left - 6} y={y(tick)} textAnchor="end" dominantBaseline="middle" className="fill-muted text-[10px] dark:fill-gray-400">{nf(tick)}</text>
          </g>
        ))}
        {dateTicks.map((date) => (
          <text key={date} x={x(date)} y={H - 6} textAnchor="middle" className="fill-muted text-[10px] dark:fill-gray-400">{shortDate(date)}</text>
        ))}
        {points.length > 1 && <path d={path} fill="none" className="stroke-primary-500 dark:stroke-primary-300" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />}
        {shown && <line x1={shown.px} x2={shown.px} y1={PAD.top} y2={PAD.top + plotH} className="stroke-warm-400 dark:stroke-gray-600" strokeWidth={1} />}
        {points.map((p, i) => (
          <circle
            key={p.date}
            cx={p.px}
            cy={p.py}
            r={i === active ? 5 : 4}
            className="fill-primary-500 stroke-white dark:fill-primary-300 dark:stroke-gray-900"
            strokeWidth={2}
          />
        ))}
      </svg>
      {shown && <Tooltip x={shown.px} y={shown.py} lines={[formatKg(shown.weight), shortDate(shown.date)]} />}
    </div>
  );
}

/** Apports moyens par semaine (jours notés), avec l'objectif en pointillés. */
export function IntakeChart({ weeks, goal }: { weeks: ProgressWeek[]; goal: number | null }) {
  const [active, setActive] = useState<number | null>(null);
  const axis = axisTicks([0, ...weeks.map((w) => w.calories ?? 0), goal ?? 0], 500);
  const y = (kcal: number) => PAD.top + (1 - kcal / axis.max) * plotH;
  const slot = plotW / weeks.length;
  const barW = Math.min(28, slot * 0.6);
  // Une date sur deux (ou trois) au-delà de 6 semaines : les étiquettes ne se chevauchent pas
  const labelEvery = weeks.length > 9 ? 3 : weeks.length > 6 ? 2 : 1;

  const pick = (event: PointerEvent<SVGSVGElement>) => {
    const index = Math.floor((pointerX(event) - PAD.left) / slot);
    setActive(index >= 0 && index < weeks.length ? index : null);
  };
  const shown = active === null ? null : weeks[active];

  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="block h-auto w-full touch-pan-y"
        role="img"
        aria-label="Apports moyens par semaine"
        onPointerMove={pick}
        onPointerDown={pick}
        onPointerLeave={(event) => { if (event.pointerType === "mouse") setActive(null); }}
      >
        {axis.ticks.map((tick) => (
          <g key={tick}>
            <line x1={PAD.left} x2={W - PAD.right} y1={y(tick)} y2={y(tick)} className="stroke-warm-200 dark:stroke-gray-800" strokeWidth={1} />
            <text x={PAD.left - 6} y={y(tick)} textAnchor="end" dominantBaseline="middle" className="fill-muted text-[10px] dark:fill-gray-400">{nf(tick)}</text>
          </g>
        ))}
        {weeks.map((week, i) => {
          const cx = PAD.left + slot * (i + 0.5);
          const top = week.calories === null ? null : y(week.calories);
          const bottom = y(0);
          return (
            <g key={week.start}>
              {i === active && <rect x={PAD.left + slot * i} y={PAD.top} width={slot} height={plotH} className="fill-warm-100 dark:fill-gray-800/60" />}
              {top !== null && (
                // Extrémité arrondie en haut, base droite sur l'axe
                <path
                  d={barPath(cx, barW, top, bottom)}
                  className="fill-primary-500 dark:fill-primary-300"
                />
              )}
              {i % labelEvery === 0 && (
                <text x={cx} y={H - 6} textAnchor="middle" className="fill-muted text-[10px] dark:fill-gray-400">{shortDate(week.start)}</text>
              )}
            </g>
          );
        })}
        {goal && (
          <g>
            <line x1={PAD.left} x2={W - PAD.right} y1={y(goal)} y2={y(goal)} className="stroke-ink dark:stroke-gray-300" strokeWidth={1.5} strokeDasharray="4 3" />
          </g>
        )}
      </svg>
      {shown && (
        <Tooltip
          x={PAD.left + slot * ((active ?? 0) + 0.5)}
          y={shown.calories === null ? PAD.top + plotH : y(shown.calories)}
          lines={[
            weekLabel(shown),
            shown.calories === null ? "Aucun jour noté" : `${formatKcal(shown.calories)} par jour en moyenne`,
            `${shown.logged_days} jour${shown.logged_days > 1 ? "s" : ""} noté${shown.logged_days > 1 ? "s" : ""} sur ${shown.days}`,
          ]}
        />
      )}
    </div>
  );
}
