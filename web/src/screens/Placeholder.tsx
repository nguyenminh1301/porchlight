export function Placeholder({ title }: { title: string }) {
  return (
    <>
      <div className="head">
        <div>
          <h1>{title}</h1>
          <p className="head-sub">This screen is being built. The call simulator works now.</p>
        </div>
      </div>
    </>
  );
}
