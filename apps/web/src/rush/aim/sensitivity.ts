// Valorant hip-fire rotation in degrees per raw mouse count at sensitivity 1.
export const yaw = 0.07;
export type MouseSettings = { sensitivity: number; dpi: number; hiveDpi?: number };

export function mouseScale({ sensitivity, dpi, hiveDpi }: MouseSettings) {
  const edpi = sensitivity * dpi;
  // Hardware DPI is already reflected in the number of counts. Only adjust
  // degrees per count when the two mouse profiles actually differ.
  return {
    edpi,
    cmPerTurn: (360 * 2.54) / (yaw * edpi),
    sensitivity: hiveDpi ? edpi / hiveDpi : sensitivity,
  };
}

export function validMouse({ sensitivity, dpi, hiveDpi }: MouseSettings) {
  const validDpi = (n: number) => Number.isInteger(n) && n >= 1 && n <= 100000;
  return (
    sensitivity >= 0.01 && sensitivity <= 10 && validDpi(dpi) && (hiveDpi === undefined || validDpi(hiveDpi))
  );
}
