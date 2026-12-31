export function hobbyRemoveButtonProps(tag: string) {
  return { type: "button" as const, "aria-label": `Xóa sở thích: ${tag}` };
}

export function withoutHobbyAt(tags: string[], index: number) {
  return tags.filter((_, i) => i !== index);
}
