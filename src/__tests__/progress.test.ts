import { readFileSync } from "fs";
import { join } from "path";
import {
  analyzeProgress, axisTicks, caloriesForGoal, maintenanceMessage, mondayOf, periodStart, progressMessage,
  progressStatus, progressWeeks, signedKg, weekLabel, weightTrend, type DayIntake, type WeighIn,
} from "@/lib/progress";

/** Jours consécutifs à partir de `from`, chacun à `calories` */
const daysFrom = (from: string, count: number, calories: number, protein = 100): DayIntake[] =>
  Array.from({ length: count }, (_, i) => {
    const d = new Date(`${from}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + i);
    return { date: d.toISOString().slice(0, 10), calories, protein };
  });

/** Pesées régulières : `start` kg puis `perWeek` kg par semaine, tous les `every` jours */
const weighInsFrom = (from: string, count: number, start: number, perWeek: number, every = 7): WeighIn[] =>
  Array.from({ length: count }, (_, i) => {
    const d = new Date(`${from}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + i * every);
    return { date: d.toISOString().slice(0, 10), weight: Math.round((start + (perWeek * i * every) / 7) * 10) / 10 };
  });

describe("semaines", () => {
  it("commence la période un lundi et finit par la semaine en cours", () => {
    expect(mondayOf("2026-12-17")).toBe("2026-12-14"); // jeudi → lundi
    expect(mondayOf("2026-12-14")).toBe("2026-12-14");
    expect(mondayOf("2026-12-20")).toBe("2026-12-14"); // dimanche
    expect(periodStart("2026-12-17", 4)).toBe("2026-11-23");
  });

  it("fait la moyenne des jours notés et des pesées de chaque semaine, sans compter les jours incomplets", () => {
    const days = [
      { date: "2026-12-07", calories: 2000, protein: 100 },
      { date: "2026-12-08", calories: 2200, protein: 120 },
      // Moins de la moitié de l'objectif : repas oubliés, jour ignoré
      { date: "2026-12-09", calories: 600, protein: 20 },
      { date: "2026-12-15", calories: 1800, protein: 90 },
    ];
    const weighIns = [{ date: "2026-12-07", weight: 80 }, { date: "2026-12-10", weight: 79.5 }];
    const weeks = progressWeeks("2026-12-17", 2, days, weighIns, 2000);
    expect(weeks).toEqual([
      { start: "2026-12-07", end: "2026-12-13", days: 7, logged_days: 2, calories: 2100, protein: 110, weight: 79.8, weigh_ins: 2 },
      // Semaine en cours : 4 jours écoulés (lundi → jeudi)
      { start: "2026-12-14", end: "2026-12-20", days: 4, logged_days: 1, calories: 1800, protein: 90, weight: null, weigh_ins: 0 },
    ]);
    expect(weekLabel(weeks[0])).toBe("Semaine du 7 déc.");
  });

  it("sans objectif, tout jour noté compte", () => {
    const weeks = progressWeeks("2026-12-13", 1, [{ date: "2026-12-09", calories: 600, protein: 20 }], [], null);
    expect(weeks[0]).toMatchObject({ logged_days: 1, calories: 600 });
  });
});

describe("tendance du poids", () => {
  it("donne la pente en kg par semaine", () => {
    expect(weightTrend(weighInsFrom("2026-11-20", 4, 80, -0.5))).toEqual({ kg_per_week: -0.5, from: "2026-11-20", to: "2026-12-11", count: 4 });
  });

  it("exige au moins 3 pesées sur au moins 10 jours", () => {
    expect(weightTrend(weighInsFrom("2026-12-01", 2, 80, -0.5, 14))).toBeNull();
    expect(weightTrend(weighInsFrom("2026-12-01", 5, 80, -0.5, 2))).toBeNull(); // 8 jours
    expect(weightTrend(weighInsFrom("2026-12-01", 3, 80, -0.5, 5))).not.toBeNull(); // 10 jours
  });

  it("situe la tendance selon l'objectif", () => {
    expect(progressStatus("perte_poids", -0.5)).toBe("en_bonne_voie");
    expect(progressStatus("perte_poids", -0.1)).toBe("trop_lent");
    expect(progressStatus("perte_poids", -1.3)).toBe("trop_rapide");
    expect(progressStatus("prise_masse", 0.3)).toBe("en_bonne_voie");
    expect(progressStatus("prise_masse", 0)).toBe("trop_lent");
    expect(progressStatus("prise_masse", 0.8)).toBe("trop_rapide");
    expect(progressStatus("maintien", 0.2)).toBe("stable");
    expect(progressStatus("maintien", -0.4)).toBe("derive");
  });
});

describe("analyse des 4 dernières semaines", () => {
  const today = "2026-12-17";

  it("estime le maintien d'après les apports notés et propose un objectif quand la perte stagne", () => {
    // 2 300 kcal par jour notés, poids stable : le maintien est vers 2 300 kcal, l'objectif de 2 300 ne fait pas perdre
    const analysis = analyzeProgress({
      today, goal: "perte_poids", goalCalories: 2300,
      days: daysFrom("2026-11-20", 28, 2300), weighIns: weighInsFrom("2026-11-20", 4, 80, 0), canLose: true,
    });
    expect(analysis).toMatchObject({
      from: "2026-11-20", to: today, status: "trop_lent", maintenance: 2300, suggested_calories: 2070,
      intake: { calories: 2300, protein: 100, logged_days: 28 },
    });
    expect(progressMessage("perte_poids", analysis)).toBe("Votre poids baisse peu sur 4 semaines : vos apports sont proches de votre maintien.");
    expect(maintenanceMessage(analysis)?.replace(/\u202f/g, " ")).toBe("D’après vos apports notés (2 300 kcal par jour en moyenne), votre maintien se situe vers 2 300 kcal.");
  });

  it("ajoute l'énergie perdue aux apports : −0,5 kg par semaine avec 1 900 kcal notés ≈ 2 450 kcal de maintien", () => {
    const analysis = analyzeProgress({
      today, goal: "perte_poids", goalCalories: 1900,
      days: daysFrom("2026-11-20", 28, 1900), weighIns: weighInsFrom("2026-11-20", 4, 80, -0.5), canLose: true,
    });
    expect(analysis).toMatchObject({ status: "en_bonne_voie", maintenance: 2450, suggested_calories: null });
    expect(progressMessage("perte_poids", analysis)).toBe("Vous perdez du poids à un rythme régulier : continuez ainsi.");
  });

  it("propose de manger plus quand la perte est trop rapide", () => {
    const analysis = analyzeProgress({
      today, goal: "perte_poids", goalCalories: 1500,
      days: daysFrom("2026-11-20", 28, 1500), weighIns: weighInsFrom("2026-11-20", 4, 85, -1.5), canLose: true,
    });
    // 1 500 + 1,5 × 7 700 / 7 = 3 150 de maintien → 2 900 kcal
    expect(analysis).toMatchObject({ status: "trop_rapide", maintenance: 3150, suggested_calories: 2900 });
  });

  it("ne propose jamais de baisser l'objectif quand le profil ne permet pas de déficit", () => {
    const analysis = analyzeProgress({
      today, goal: "perte_poids", goalCalories: 2300,
      days: daysFrom("2026-11-20", 28, 2300), weighIns: weighInsFrom("2026-11-20", 4, 50, 0), canLose: false,
    });
    expect(analysis).toMatchObject({ status: "trop_lent", maintenance: 2300, suggested_calories: null });
  });

  it("prise de masse qui stagne : objectif au-dessus du maintien", () => {
    const analysis = analyzeProgress({
      today, goal: "prise_masse", goalCalories: 2600,
      days: daysFrom("2026-11-20", 28, 2600), weighIns: weighInsFrom("2026-11-20", 4, 70, 0), canLose: true,
    });
    expect(analysis).toMatchObject({ status: "trop_lent", maintenance: 2600, suggested_calories: 2860 });
  });

  it("sans assez de jours notés, donne la tendance mais pas de maintien", () => {
    const analysis = analyzeProgress({
      today, goal: "maintien", goalCalories: 2200,
      days: daysFrom("2026-11-20", 10, 2200), weighIns: weighInsFrom("2026-11-20", 4, 70, 0.1), canLose: true,
    });
    expect(analysis).toMatchObject({ status: "stable", maintenance: null, suggested_calories: null });
    expect(maintenanceMessage(analysis)).toBe("Notez vos repas au moins 14 jours sur 4 semaines pour estimer votre maintien (10 jours pour l’instant).");
  });

  it("sans assez de pesées, invite à se peser", () => {
    const analysis = analyzeProgress({ today, goal: "maintien", goalCalories: 2200, days: [], weighIns: [{ date: today, weight: 70 }], canLose: true });
    expect(analysis).toMatchObject({ trend: null, status: null, maintenance: null, intake: null });
    expect(progressMessage("maintien", analysis)).toBe("Pesez-vous au moins 3 fois sur 10 jours ou plus pour voir la tendance de votre poids.");
    expect(maintenanceMessage(analysis)).toBeNull();
  });

  it("ignore les pesées et les jours plus anciens que 4 semaines", () => {
    const analysis = analyzeProgress({
      today, goal: "maintien", goalCalories: 2200,
      days: daysFrom("2026-10-01", 40, 2200), weighIns: weighInsFrom("2026-10-01", 6, 70, 0), canLose: true,
    });
    expect(analysis).toMatchObject({ trend: null, intake: null });
  });
});

describe("textes et graduations", () => {
  it("formate une variation signée", () => {
    expect(signedKg(-0.42).replace(/\u202f/g, " ")).toBe("−0,4 kg");
    expect(signedKg(0.25)).toBe("+0,3 kg");
    expect(signedKg(0)).toBe("0,0 kg");
  });

  it("garde l'objectif proposé au-dessus du plancher", () => {
    expect(caloriesForGoal("perte_poids", 1300)).toBe(1200);
    expect(caloriesForGoal("maintien", 2234)).toBe(2230);
  });

  it("choisit des graduations rondes", () => {
    expect(axisTicks([78.2, 80.6], 2)).toEqual({ min: 78, max: 81, ticks: [78, 79, 80, 81] });
    expect(axisTicks([0, 2340], 500)).toEqual({ min: 0, max: 3000, ticks: [0, 1000, 2000, 3000] });
    expect(axisTicks([], 2)).toEqual({ min: 0, max: 2, ticks: [0, 2] });
  });
});

describe("copie mobile", () => {
  it("est identique au calcul web (hors en-tête)", () => {
    const strip = (text: string) => text.replace(/^\/\*\*[\s\S]*?\*\/\n/, "");
    const web = readFileSync(join(__dirname, "../lib/progress.ts"), "utf8");
    const mobile = readFileSync(join(__dirname, "../../mobile/src/lib/progress.ts"), "utf8");
    expect(strip(mobile)).toBe(strip(web));
  });
});
