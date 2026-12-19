// نفس الحدود لبطاقات الألعاب والتحقق من الاستعداد. الحكم ليس لاعباً.
export const perTeamMinimum = game => game === "ghareeb" ? 3 : ["codenames", "taboo", "draw"].includes(game) ? 2 : 1;
export const individualMinimum = game => game === "ghareeb" ? 3 : 2;

export function minimumLabel(game) {
  if (game === "ghareeb") return `${individualMinimum(game)}+ فردي · ${perTeamMinimum(game) * 2}+ فرق`;
  const count = perTeamMinimum(game) * 2;
  return count === 2 ? "لاعبان أو أكثر" : `${count} لاعبين أو أكثر`;
}
