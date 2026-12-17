import { useState } from "react";
import { View, Text, StyleSheet, type GestureResponderEvent, type LayoutChangeEvent } from "react-native";
import Svg, { Circle, G, Line, Path, Rect, Text as SvgText } from "react-native-svg";
import { addDaysTo, axisTicks, daysBetween, formatKcal, formatKg, shortDate, weekLabel, type ProgressWeek, type WeighIn } from "../../lib/progress";
import { colors } from "../../theme/colors";
import { fonts } from "../../theme/typography";

/** Repère commun (identique à la PWA) : marges pour les graduations à gauche et les dates en bas */
const W = 340;
const H = 168;
const PAD = { left: 40, right: 10, top: 12, bottom: 24 };
const plotW = W - PAD.left - PAD.right;
const plotH = H - PAD.top - PAD.bottom;

const nf = (value: number) => value.toLocaleString("fr-FR");

const barPath = (cx: number, width: number, top: number, bottom: number) => {
  const r = Math.min(4, (bottom - top) / 2, width / 2);
  const l = cx - width / 2;
  const rt = cx + width / 2;
  return `M${l},${bottom} V${top + r} Q${l},${top} ${l + r},${top} H${rt - r} Q${rt},${top} ${rt},${top + r} V${bottom} Z`;
};

/** Toucher → abscisse dans le repère du graphique */
function useTouchX() {
  const [width, setWidth] = useState(W);
  const onLayout = (event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width || W);
  const toX = (event: GestureResponderEvent) => (event.nativeEvent.locationX / width) * W;
  return { width, onLayout, toX };
}

function Tooltip({ x, y, lines, width }: { x: number; y: number; lines: string[]; width: number }) {
  const left = (Math.min(0.8, Math.max(0.2, x / W))) * width;
  return (
    <View pointerEvents="none" accessibilityLiveRegion="polite" style={[st.tooltip, { left: left - 108, bottom: (1 - y / H) * (width * H / W) + 8 }]}>
      {lines.map((line, i) => <Text key={i} style={i === 0 ? st.tooltipTitle : st.tooltipLine}>{line}</Text>)}
    </View>
  );
}

const Grid = ({ ticks, y }: { ticks: number[]; y: (v: number) => number }) => (
  <>
    {ticks.map((tick) => (
      <G key={tick}>
        <Line x1={PAD.left} x2={W - PAD.right} y1={y(tick)} y2={y(tick)} stroke={colors.warm[200]} strokeWidth={1} />
        <SvgText x={PAD.left - 6} y={y(tick) + 3} textAnchor="end" fontSize={10} fontFamily={fonts.regular} fill={colors.muted}>{nf(tick)}</SvgText>
      </G>
    ))}
  </>
);

/** Courbe des pesées sur la période (de `start` au dimanche de la semaine en cours). */
export function WeightChart({ weighIns, start, end }: { weighIns: WeighIn[]; start: string; end: string }) {
  const [active, setActive] = useState<number | null>(null);
  const touch = useTouchX();
  const span = Math.max(1, daysBetween(start, end));
  const axis = axisTicks(weighIns.map((w) => w.weight), 2);
  const x = (date: string) => PAD.left + (daysBetween(start, date) / span) * plotW;
  const y = (weight: number) => PAD.top + (1 - (weight - axis.min) / (axis.max - axis.min)) * plotH;
  const points = weighIns.map((w) => ({ ...w, px: x(w.date), py: y(w.weight) }));
  const path = points.map((p, i) => `${i ? "L" : "M"}${p.px.toFixed(1)},${p.py.toFixed(1)}`).join(" ");
  const step = span > 70 ? 28 : 14;
  const dateTicks = Array.from({ length: Math.floor(span / step) + 1 }, (_, i) => addDaysTo(start, i * step));

  const nearest = (event: GestureResponderEvent) => {
    if (!points.length) return;
    const px = touch.toX(event);
    let best = 0;
    points.forEach((p, i) => { if (Math.abs(p.px - px) < Math.abs(points[best].px - px)) best = i; });
    setActive(best);
  };
  const shown = active === null ? null : points[active];

  return (
    <View
      onLayout={touch.onLayout}
      onStartShouldSetResponder={() => true}
      onResponderGrant={nearest}
      onResponderMove={nearest}
      accessible
      accessibilityLabel={`Poids : ${weighIns.length} pesée${weighIns.length > 1 ? "s" : ""} sur la période`}
    >
      <Svg width="100%" height={touch.width * H / W} viewBox={`0 0 ${W} ${H}`} pointerEvents="none">
        <Grid ticks={axis.ticks} y={y} />
        {dateTicks.map((date) => (
          <SvgText key={date} x={x(date)} y={H - 6} textAnchor="middle" fontSize={10} fontFamily={fonts.regular} fill={colors.muted}>{shortDate(date)}</SvgText>
        ))}
        {points.length > 1 && <Path d={path} fill="none" stroke={colors.primary[500]} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />}
        {shown && <Line x1={shown.px} x2={shown.px} y1={PAD.top} y2={PAD.top + plotH} stroke={colors.warm[400]} strokeWidth={1} />}
        {points.map((p, i) => (
          <Circle key={p.date} cx={p.px} cy={p.py} r={i === active ? 5 : 4} fill={colors.primary[500]} stroke={colors.white} strokeWidth={2} />
        ))}
      </Svg>
      {shown && <Tooltip x={shown.px} y={shown.py} width={touch.width} lines={[formatKg(shown.weight), shortDate(shown.date)]} />}
    </View>
  );
}

/** Apports moyens par semaine (jours notés), avec l'objectif en pointillés. */
export function IntakeChart({ weeks, goal }: { weeks: ProgressWeek[]; goal: number | null }) {
  const [active, setActive] = useState<number | null>(null);
  const touch = useTouchX();
  const axis = axisTicks([0, ...weeks.map((w) => w.calories ?? 0), goal ?? 0], 500);
  const y = (kcal: number) => PAD.top + (1 - kcal / axis.max) * plotH;
  const slot = plotW / weeks.length;
  const barW = Math.min(28, slot * 0.6);
  // Une date sur deux (ou trois) au-delà de 6 semaines : les étiquettes ne se chevauchent pas
  const labelEvery = weeks.length > 9 ? 3 : weeks.length > 6 ? 2 : 1;

  const pick = (event: GestureResponderEvent) => {
    const index = Math.floor((touch.toX(event) - PAD.left) / slot);
    setActive(index >= 0 && index < weeks.length ? index : null);
  };
  const shown = active === null ? null : weeks[active];

  return (
    <View onLayout={touch.onLayout} onStartShouldSetResponder={() => true} onResponderGrant={pick} onResponderMove={pick}
      accessible accessibilityLabel="Apports moyens par semaine">
      <Svg width="100%" height={touch.width * H / W} viewBox={`0 0 ${W} ${H}`} pointerEvents="none">
        <Grid ticks={axis.ticks} y={y} />
        {weeks.map((week, i) => {
          const cx = PAD.left + slot * (i + 0.5);
          return (
            <G key={week.start}>
              {i === active && <Rect x={PAD.left + slot * i} y={PAD.top} width={slot} height={plotH} fill={colors.warm[100]} />}
              {week.calories !== null && <Path d={barPath(cx, barW, y(week.calories), y(0))} fill={colors.primary[500]} />}
              {i % labelEvery === 0 && <SvgText x={cx} y={H - 6} textAnchor="middle" fontSize={10} fontFamily={fonts.regular} fill={colors.muted}>{shortDate(week.start)}</SvgText>}
            </G>
          );
        })}
        {goal ? (
          <G>
            <Line x1={PAD.left} x2={W - PAD.right} y1={y(goal)} y2={y(goal)} stroke={colors.ink} strokeWidth={1.5} strokeDasharray="4 3" />
          </G>
        ) : null}
      </Svg>
      {shown && (
        <Tooltip
          x={PAD.left + slot * ((active ?? 0) + 0.5)}
          y={shown.calories === null ? PAD.top + plotH : y(shown.calories)}
          width={touch.width}
          lines={[
            weekLabel(shown),
            shown.calories === null ? "Aucun jour noté" : `${formatKcal(shown.calories)} par jour en moyenne`,
            `${shown.logged_days} jour${shown.logged_days > 1 ? "s" : ""} noté${shown.logged_days > 1 ? "s" : ""} sur ${shown.days}`,
          ]}
        />
      )}
    </View>
  );
}

const st = StyleSheet.create({
  tooltip: { position: "absolute", width: 216, backgroundColor: colors.ink, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8 },
  tooltipTitle: { fontFamily: fonts.semibold, fontSize: 12, color: colors.white },
  tooltipLine: { fontFamily: fonts.regular, fontSize: 12, color: colors.warm[300] },
});
