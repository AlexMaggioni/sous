// Each screen's stand-in until its stage builds it: an h1 with the screen's name and its params.

/** The h1 of a screen: its name, then each param as "key value". */
export function Placeholder({ screen, params = {} }: { screen: string; params?: Record<string, string> }) {
  const words = [screen, ...Object.entries(params).map(([key, value]) => `${key} ${value}`)];
  return (
    <div className="scroll">
      <div className="page">
        <h1>{words.join(", ")}</h1>
      </div>
    </div>
  );
}
