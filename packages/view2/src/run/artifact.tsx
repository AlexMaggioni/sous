import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { artifactQuery, artifactsQuery } from "../api/run-queries.ts";
import { FileIcon } from "../ui/icons.tsx";
import { Markdown } from "../ui/markdown.tsx";
import { RelativeTime } from "../ui/relative-time.tsx";
import { visibleLines } from "../visible.ts";

// The artifact views: /runs/$id/artifacts lists every file the run's entries saved, and
// /runs/$id/artifact?entry=&file= shows one. Markdown shows rendered, JSON pretty-printed, text as
// text, an image as an image, and any other file as a link that downloads it.

/** A size in bytes as people read it. */
function sizeOf(bytes: number): string {
  if (bytes < 1024) return bytes === 1 ? "1 byte" : `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** The list of a run's artifacts. */
export function ArtifactsPage({ id }: { id: string }) {
  const artifacts = useQuery(artifactsQuery(id));
  return (
    <div className="scroll">
      <div className="page artifacts">
        <Link to="/runs/$id" params={{ id }} search={{}} className="link back">
          Back to the run
        </Link>
        <h1>Artifacts</h1>
        {artifacts.error ? <p className="muted">{artifacts.error.message}</p> : null}
        {artifacts.data && artifacts.data.length === 0 ? <p className="muted">The run saved no artifact yet.</p> : null}
        {artifacts.data?.length ? (
          <ul className="art-list">
            {artifacts.data.map((artifact) => (
              <li key={artifact.path}>
                <Link to="/runs/$id/artifact" params={{ id }} search={{ entry: artifact.entry, file: artifact.file }} className="file-link">
                  <FileIcon />
                  <span className="mono">{artifact.file}</span>
                </Link>
                <span className="mono muted">{artifact.entry}</span>
                <span className="muted">{sizeOf(artifact.bytes)}</span>
                <span className="muted">
                  <RelativeTime at={artifact.at} />
                </span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  );
}

/** One artifact of a run, shown by its kind. */
export function ArtifactPage({ id, entry, file }: { id: string; entry: string; file: string }) {
  const shown = useQuery(artifactQuery(id, { entry, file }));
  const data = shown.data;
  return (
    <div className="scroll">
      <div className="page artifact">
        <Link to="/runs/$id/artifacts" params={{ id }} className="link back">
          All artifacts of the run
        </Link>
        <h1 className="mono">{file}</h1>
        <p className="muted">
          Saved by <span className="mono">{entry}</span>
        </p>
        {shown.error ? <p className="muted">{shown.error.message}</p> : null}
        {data?.kind === "markdown" ? <Markdown variant="doc" under>{data.text}</Markdown> : null}
        {data?.kind === "json" || data?.kind === "text" ? <pre className="art-text" data-kind={data.kind}>{visibleLines(data.text)}</pre> : null}
        {data?.kind === "image" ? <img className="art-img" src={data.url} alt={file} /> : null}
        {data?.kind === "file" ? (
          <a className="btn" href={data.url} download={file}>
            Download {file}
          </a>
        ) : null}
      </div>
    </div>
  );
}
