interface Totals {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
}

const RADIUS = 52;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
const format = (value: number) => Math.round(value).toLocaleString("fr-FR");

/** Anneau des calories du jour et barres des macronutriments, par rapport aux objectifs. */
export function CalorieRing({ consumed, goals, loading }: { consumed: Totals; goals: Totals; loading?: boolean }) {
  const ratio = goals.calories > 0 ? Math.min(consumed.calories / goals.calories, 1) : 0;
  const percent = Math.round(ratio * 100);
  const macros = [
    { label: "Protéines", value: consumed.protein, goal: goals.protein, color: "bg-primary-500" },
    { label: "Glucides", value: consumed.carbs, goal: goals.carbs, color: "bg-primary-400" },
    { label: "Lipides", value: consumed.fat, goal: goals.fat, color: "bg-primary-300" },
  ];

  return (
    <section aria-label="Calories du jour" aria-busy={loading} className="flex items-center gap-5 rounded-card bg-white p-5 dark:bg-gray-900">
      <div className="relative h-[120px] w-[120px] shrink-0">
        <svg width="120" height="120" viewBox="0 0 120 120" role="img" aria-label={`${percent} % de l’objectif calorique`}>
          <circle cx="60" cy="60" r={RADIUS} fill="none" strokeWidth="12" className="stroke-primary-100 dark:stroke-gray-800" />
          <circle
            cx="60" cy="60" r={RADIUS} fill="none" strokeWidth="12" strokeLinecap="round"
            // À 0, l'extrémité arrondie dessinerait un point : arc masqué
            opacity={ratio > 0 ? 1 : 0}
            strokeDasharray={`${CIRCUMFERENCE * ratio} ${CIRCUMFERENCE}`}
            transform="rotate(-90 60 60)"
            className="stroke-primary-500 transition-[stroke-dasharray] duration-700 ease-out"
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="font-numeric text-2xl font-semibold text-ink dark:text-white">{loading ? "…" : format(consumed.calories)}</span>
          <span className="text-xs text-muted dark:text-gray-400">/ {format(goals.calories)} kcal</span>
        </div>
      </div>
      <div className="flex flex-1 flex-col gap-3">
        {macros.map((macro) => (
          <div key={macro.label} className="flex flex-col gap-1.5">
            <div className="flex justify-between text-[13px] text-ink dark:text-gray-200">
              <span>{macro.label}</span>
              <span className="font-numeric text-muted dark:text-gray-400">{format(macro.value)} / {format(macro.goal)} g</span>
            </div>
            <div className="h-1.5 rounded-full bg-warm-100 dark:bg-gray-800">
              <div
                className={`h-1.5 rounded-full ${macro.color} transition-[width] duration-700 ease-out`}
                style={{ width: `${macro.goal > 0 ? Math.min((macro.value / macro.goal) * 100, 100) : 0}%` }}
              />
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
