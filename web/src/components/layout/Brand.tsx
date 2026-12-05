// The name is real text beside the logo mark.
export function Brand({ light }: { light?: boolean }) {
  return (
    <div className={`brand ${light ? 'brand--light' : ''}`}>
      <img src="/logo-mark.png" alt="" />
      <span>
        Pariksha<b>Hub</b>
      </span>
    </div>
  );
}
