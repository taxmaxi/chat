// A brand's mark. Some have a drawing of their own for light backgrounds.
const onLight = new Set(["solana", "jupiter", "raydium", "taxmaxi", "polygon"]);

export function Mark({ name, className = "size-5" }: { name: string; className?: string }) {
  if (name.startsWith("letter:"))
    return <span aria-hidden="true" className={`grid flex-none place-items-center rounded-full bg-surface-sunken text-[0.625rem] font-medium text-content-secondary ${className}`}>{name.slice(7)}</span>;
  // A coin's own picture, by its address.
  if (/^(https?:|\/)/.test(name)) return <img src={name} alt="" className={`block flex-none rounded-full object-cover ${className}`} />;
  return (
    <picture className={`block flex-none ${className}`}>
      {onLight.has(name) && <source srcSet={`/logos/${name}-light.svg`} media="(prefers-color-scheme: light)" />}
      <img src={`/logos/${name}.svg`} alt="" className="size-full object-contain" />
    </picture>
  );
}
