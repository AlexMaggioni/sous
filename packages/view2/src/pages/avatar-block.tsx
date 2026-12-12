import type { Avatar, Color, Program, Shape } from "../api/contract.ts";
import { AvatarSvg } from "../ui/avatar.tsx";
import { Hint } from "../ui/hint.tsx";

// E's avatarBlock (app.js:751-758): the agent page's Avatar row. It shows the avatar, its shape and
// color, the line that sets it, the swatches a pick would offer, and where the avatar shows.

/** The shapes in avatar.ts SHAPES's order, E's SHAPE_NAMES. */
const SHAPES: Shape[] = ["circle", "square", "hex", "blob", "drop"];

/** The seven colors a pick uses, E's PALETTE. Stone is for setup, so it has no swatch. */
const COLORS: Color[] = ["sage", "lavender", "teal", "rose", "olive", "sand", "slate"];

/**
 * What follows "shape, color" (G11): ", picked from the name" when avatar.ts picked both keys,
 * ", shape picked from the name" or ", color picked from the name" when it picked one, else nothing.
 */
function pickedText({ picked }: Avatar): string {
  if (picked.shape && picked.color) return ", picked from the name";
  if (picked.shape) return ", shape picked from the name";
  if (picked.color) return ", color picked from the name";
  return "";
}

/** The avatar line in the syntax of the program's agent file, as a file would write `avatar`. */
const lineOf = (avatar: Avatar, program: Program) =>
  program === "codex" ? `avatar = { shape = "${avatar.shape}", color = "${avatar.color}" }` : `avatar: { shape: ${avatar.shape}, color: ${avatar.color} }`;

/**
 * The Avatar row of an agent. `line` is the avatar line as the file writes it, shown as it is when
 * set, even a half-bad one. With none, the row shows the line that would set this avatar. The
 * swatches mark the shown shape and color with .on. They are a focusable group whose hint says a
 * pick comes with editing (G12).
 */
export function AvatarBlock({ name, avatar, program, line }: { name: string; avatar: Avatar; program: Program; line?: string }) {
  const letter = name.charAt(0).toUpperCase();
  const picked = pickedText(avatar);
  return (
    <>
      <div className="av-row">
        <AvatarSvg spec={avatar} letter={letter} size={36} />
        <div>
          <div>
            {`${avatar.shape}, ${avatar.color}`}
            {picked ? <span className="muted">{picked}</span> : null}
          </div>
          <div className="mono muted">{line ?? lineOf(avatar, program)}</div>
        </div>
      </div>
      <Hint text="Picking it here comes with editing">
        <div className="swatches" role="group" aria-label="Avatar shapes and colors" tabIndex={0}>
          {SHAPES.map((shape) => (
            <span key={shape} className={shape === avatar.shape ? "sw on" : "sw"}>
              <AvatarSvg spec={{ ...avatar, shape }} letter={letter} size={24} />
            </span>
          ))}
          <span className="sep" />
          {COLORS.map((color) => (
            <span key={color} className={color === avatar.color ? "sw on" : "sw"}>
              <AvatarSvg spec={{ ...avatar, color }} size={24} />
            </span>
          ))}
        </div>
      </Hint>
      <div className="hint">The avatar line of the agent file sets it. It shows on the graph, in the thread and in the box. Picking it here comes with editing.</div>
    </>
  );
}
