export function isCategorySelected(
  selectedIds: readonly string[],
  categoryId: string,
): boolean {
  return selectedIds.includes(categoryId);
}
