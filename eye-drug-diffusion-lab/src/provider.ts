export const PDE_DISPLAY_MIN_UG_PER_ML = 1e-5;
export const PDE_DISPLAY_MAX_UG_PER_ML = 25_000;

export function fixedLogLevel(concentrationUgPerMl: number): number {
	const displayValue = Math.max(0, concentrationUgPerMl);
	if (displayValue === 0) return 0;
	const bounded = Math.max(PDE_DISPLAY_MIN_UG_PER_ML, Math.min(PDE_DISPLAY_MAX_UG_PER_ML, displayValue));
	return Math.log(bounded / PDE_DISPLAY_MIN_UG_PER_ML) /
		Math.log(PDE_DISPLAY_MAX_UG_PER_ML / PDE_DISPLAY_MIN_UG_PER_ML);
}