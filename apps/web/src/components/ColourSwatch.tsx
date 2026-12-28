export function ColourSwatch({
  hex,
  hexes,
  size = 24,
  translucent = false,
  label,
}: {
  hex?: string;
  hexes?: string[];
  size?: number;
  translucent?: boolean;
  label?: string;
}) {
  const valid = (hexes ?? []).filter((h) => /^#[0-9A-Fa-f]{6}$/.test(h));
  let background = 'var(--color-surface-subtle)';

  if (valid.length >= 2) {
    const stops = valid
      .map((color, idx) => {
        const start = Math.round((idx / valid.length) * 100);
        const end = Math.round(((idx + 1) / valid.length) * 100);
        return `${color} ${start}%, ${color} ${end}%`;
      })
      .join(', ');
    background = `conic-gradient(${stops})`;
  } else if (valid.length === 1) {
    background = valid[0]!;
  } else if (hex && /^#[0-9A-Fa-f]{6}$/.test(hex)) {
    background = hex;
  }

  return (
    <span
      className="colour-swatch"
      style={{
        width: `${size}px`,
        height: `${size}px`,
        background,
        opacity: translucent ? 0.72 : 1,
      }}
      title={label}
      aria-hidden="true"
    />
  );
}
