export interface FlagOption {
  code: string;
  label: string;
  emoji: string;
  color: string;
}

export const FLAG_OPTIONS: FlagOption[] = [
  { code: "UN", label: "Coalition", emoji: "🌐", color: "#38bdf8" },
  { code: "US", label: "Vanguard", emoji: "🇺🇸", color: "#3b82f6" },
  { code: "GB", label: "Crown", emoji: "🇬🇧", color: "#6366f1" },
  { code: "FR", label: "Bastion", emoji: "🇫🇷", color: "#60a5fa" },
  { code: "DE", label: "Iron", emoji: "🇩🇪", color: "#f59e0b" },
  { code: "JP", label: "Rising Sun", emoji: "🇯🇵", color: "#f43f5e" },
  { code: "KR", label: "Seoul", emoji: "🇰🇷", color: "#a855f7" },
  { code: "IN", label: "Lotus", emoji: "🇮🇳", color: "#fb923c" },
  { code: "BR", label: "Verdant", emoji: "🇧🇷", color: "#10b981" },
  { code: "CA", label: "Northern", emoji: "🇨🇦", color: "#ef4444" },
  { code: "AU", label: "Southern", emoji: "🇦🇺", color: "#14b8a6" },
  { code: "CH", label: "Alpine", emoji: "🇨🇭", color: "#ec4899" },
  { code: "SE", label: "Nordic", emoji: "🇸🇪", color: "#eab308" },
  { code: "UA", label: "Trident", emoji: "🇺🇦", color: "#0ea5e9" },
  { code: "EG", label: "Sun", emoji: "🇪🇬", color: "#d97706" },
  { code: "MX", label: "Aztec", emoji: "🇲🇽", color: "#22c55e" },
];

const FLAG_MAP = new Map(FLAG_OPTIONS.map((f) => [f.code, f]));

export function getFlag(code: string | null | undefined): FlagOption {
  return (code && FLAG_MAP.get(code)) || FLAG_OPTIONS[0];
}
