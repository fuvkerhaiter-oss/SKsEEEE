/**
 * Folder stock colors. Keys are stored in the database (skills.accent), so they
 * stay stable even though the labels describe archival folder colors.
 * Every pair below passes WCAG AA (≥ 4.5:1) for normal text.
 */
export const accents = {
  ember: { label: "Pressboard red", face: "#B3402F", ink: "#FFFFFF" },
  aurora: { label: "Archive blue", face: "#2F5597", ink: "#FFFFFF" },
  gold: { label: "Manila", face: "#E7C97E", ink: "#1B1F3B" },
  ice: { label: "Sky", face: "#9CC1E3", ink: "#1B1F3B" },
  venom: { label: "Ledger green", face: "#3F7A57", ink: "#FFFFFF" },
  rose: { label: "Rose", face: "#D9899C", ink: "#1B1F3B" },
  mono: { label: "Slate", face: "#6E7584", ink: "#FFFFFF" },
} as const;

export type AccentKey = keyof typeof accents;
export const accentKeys = Object.keys(accents) as AccentKey[];
export const getAccent = (key: string | null | undefined) =>
  accents[(key ?? "") as AccentKey] ?? accents.gold;

/** CSS variables for a folder in this color. */
export const folderStyle = (key: string | null | undefined, tabOffset?: string) => {
  const a = getAccent(key);
  return { "--folder": a.face, "--folder-ink": a.ink, ...(tabOffset ? { "--tab-offset": tabOffset } : {}) } as React.CSSProperties;
};
