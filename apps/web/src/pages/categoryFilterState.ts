export function isCategoryFilterPressed(
  activeCategoryId: string | undefined,
  categoryId: string | undefined,
): boolean {
  return activeCategoryId === categoryId;
}
