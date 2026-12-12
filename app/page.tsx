"use client";

import { useRef, useState } from "react";
import { SAMPLE_NOTICE } from "@/lib/sample";

type Deadline = { date: string; raw: string; what: string; consequence: string };
type Contact = { label: string; value: string };
type Notice = {
  summary: string;
  jurisdiction: string;
  department: string;
  department_basis: "stated" | "inferred" | "unknown";
  topic: string;
  deadlines: Deadline[];
  actions: string[];
  documents: string[];
  contacts: Contact[];
  consequences: string;
  quotes: string[];
  draft_reply: string;
};
type Finding = { claim: string; source_url: string; source_title: string };
type PhaseState = "idle" | "active" | "done" | "failed";
type TabKey = "steps" | "checked" | "document" | "contact";

const PHASES = [
  { key: "extract", label: "Reading the notice" },
  { key: "sources", label: "Searching official sources" },
  { key: "verify", label: "Checking what they confirm" },
] as const;

function dayGap(iso: string) {
  if (!iso) return null;
  const then = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(then.getTime())) return null;
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  return Math.round((then.getTime() - now.getTime()) / 86_400_000);
}

function longDate(iso: string) {
  const d = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-US", { month: "long", day: "numeric" });
}

function shortDate(iso: string) {
  const d = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function countdown(days: number | null) {
  if (days === null) return null;
  if (days < 0) return `${Math.abs(days)} day${Math.abs(days) === 1 ? "" : "s"} ago`;
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  return `${days} days from now`;
}

function hostOf(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

export default function Page() {
  const [phases, setPhases] = useState<Record<string, PhaseState>>({});
  const [notice, setNotice] = useState<Notice | null>(null);
  const [findings, setFindings] = useState<Finding[]>([]);
  const [unverified, setUnverified] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [running, setRunning] = useState(false);
  const [over, setOver] = useState(false);
  const [copied, setCopied] = useState(false);
  const [tab, setTab] = useState<TabKey>("steps");
  const fileInput = useRef<HTMLInputElement>(null);

  async function run(payload: Record<string, unknown>) {
    setRunning(true);
    setNotice(null);
    setFindings([]);
    setUnverified([]);
    setError("");
    setQuery("");
    setTab("steps");
    setPhases({ extract: "active" });

    try {
      const res = await fetch("/api/analyze", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.body) throw new Error("No response from the server");

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";

        for (const line of lines) {
          if (!line.trim()) continue;
          const ev = JSON.parse(line);

          if (ev.phase === "error") {
            setError(ev.message);
            setPhases((p) => ({ ...p, extract: "failed" }));
            continue;
          }
          if (ev.phase === "done") continue;

          if (ev.status === "start") {
            setPhases((p) => ({ ...p, [ev.phase]: "active" }));
            if (ev.query) setQuery(ev.query);
          }
          if (ev.status === "error") setPhases((p) => ({ ...p, [ev.phase]: "failed" }));
          if (ev.status === "done") {
            setPhases((p) => ({ ...p, [ev.phase]: "done" }));
            if (ev.phase === "extract") setNotice(ev.notice as Notice);
            if (ev.phase === "verify") {
              setFindings((ev.findings ?? []) as Finding[]);
              setUnverified((ev.unverified ?? []) as string[]);
            }
          }
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  }

  async function handleFile(file: File) {
    const buf = await file.arrayBuffer();
    let binary = "";
    const bytes = new Uint8Array(buf);
    for (let i = 0; i < bytes.length; i += 8192) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    }
    await run({ fileBase64: btoa(binary), mediaType: file.type });
  }

  const started = running || notice !== null || error !== "";
  const primary = notice?.deadlines?.[0];
  const later = notice?.deadlines?.slice(1) ?? [];

  const tabs: { key: TabKey; label: string; count?: number }[] = notice
    ? [
        { key: "steps", label: "Steps", count: notice.actions.length },
        { key: "checked", label: "Checked", count: findings.length },
        { key: "document", label: "Document" },
        { key: "contact", label: "Contact" },
      ]
    : [];

  return (
    <>
      <header className="masthead">
        <span className="wordmark">Notice2Next</span>
        <p>What it means, what to do, by when.</p>
      </header>

      {!started && (
        <main className="intro">
          <div className="lede">
            <h1>A letter from the city shouldn&rsquo;t need a lawyer.</h1>
            <p>
              Photograph the notice you were sent. You&rsquo;ll get back what it means in plain
              words, every date you&rsquo;re on the hook for, and what official sources say about
              how to respond.
            </p>
          </div>

          <button
            className="envelope"
            data-over={over}
            onClick={() => fileInput.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setOver(true);
            }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setOver(false);
              const f = e.dataTransfer.files?.[0];
              if (f) handleFile(f);
            }}
          >
            <div className="envelope-meta">
              <span>OFFICIAL BUSINESS</span>
              <span className="stamp">RESPOND BY</span>
            </div>
            <div className="window">
              <strong>Drop the letter here</strong>
              <span>Photo or PDF, up to 4 MB</span>
            </div>
          </button>

          <p className="under-envelope">
            No letter on you? Decode a{" "}
            <button className="linkish" onClick={() => run({ text: SAMPLE_NOTICE })}>
              sample notice
            </button>{" "}
            instead &mdash; a fictional one, written for this demo.
          </p>

          <input
            ref={fileInput}
            type="file"
            accept="image/png,image/jpeg,image/webp,application/pdf"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleFile(f);
            }}
          />
        </main>
      )}

      {started && !notice && (
        <main className="intro">
          <ul className="pipeline">
            {PHASES.map((p) => {
              const state = phases[p.key] ?? "idle";
              const tick =
                state === "done" ? "✓" : state === "failed" ? "!" : state === "active" ? "›" : "·";
              return (
                <li key={p.key} data-state={state}>
                  <span className="tick">{tick}</span>
                  <span>
                    {p.label}
                    {p.key === "sources" && state !== "idle" && query ? ` — ${query}` : ""}
                  </span>
                </li>
              );
            })}
          </ul>

          {error && (
            <div className="failure">
              <h2>That didn&rsquo;t go through</h2>
              <p>
                <code>{error}</code>
              </p>
              <button className="btn ghost" onClick={() => location.reload()}>
                Start over
              </button>
            </div>
          )}
        </main>
      )}

      {notice && (
        <main className="split">
          <aside className="verdict">
            {primary ? (
              <>
                <p className="verdict-kicker">Respond by</p>
                <p className="verdict-date">
                  {primary.date ? longDate(primary.date) : primary.raw}
                </p>
                {countdown(dayGap(primary.date)) && (
                  <p className="verdict-count">{countdown(dayGap(primary.date))}</p>
                )}
                <p className="verdict-do">{primary.what}</p>
                {later.length > 0 && (
                  <ul className="verdict-later">
                    {later.map((d, i) => (
                      <li key={i}>
                        <b>{d.date ? shortDate(d.date) : d.raw}</b>
                        <span>{d.what}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            ) : (
              <>
                <p className="verdict-kicker">No deadline found</p>
                <p className="verdict-do">
                  This notice doesn&rsquo;t state a date you must act by. Read the steps, then call
                  the office to confirm.
                </p>
              </>
            )}

            <div className="verdict-foot">
              <p className="verdict-issuer">
                {notice.department || "Issuing department not printed on the notice"}
              </p>
              {notice.jurisdiction && <p className="verdict-place">{notice.jurisdiction}</p>}
              {notice.department_basis !== "stated" && (
                <p className="verdict-place">Department {notice.department_basis}</p>
              )}
              <button className="btn ghost small" onClick={() => location.reload()}>
                Decode another letter
              </button>
            </div>
          </aside>

          <section className="detail">
            <p className="summary">{notice.summary}</p>

            <div className="tabs" role="tablist">
              {tabs.map((t) => (
                <button
                  key={t.key}
                  role="tab"
                  aria-selected={tab === t.key}
                  className="tab"
                  data-on={tab === t.key}
                  onClick={() => setTab(t.key)}
                >
                  {t.label}
                  {typeof t.count === "number" && t.count > 0 && (
                    <span className="tab-count">{t.count}</span>
                  )}
                </button>
              ))}
            </div>

            <div className="panel" role="tabpanel">
              {tab === "steps" && (
                <>
                  <ol className="steps">
                    {notice.actions.map((a, i) => (
                      <li key={i}>{a}</li>
                    ))}
                  </ol>
                  {notice.documents.length > 0 && (
                    <>
                      <h3>Bring these</h3>
                      <ul className="plain">
                        {notice.documents.map((d, i) => (
                          <li key={i}>{d}</li>
                        ))}
                      </ul>
                    </>
                  )}
                </>
              )}

              {tab === "checked" && (
                <>
                  {findings.length > 0 ? (
                    findings.map((f, i) => (
                      <div className="finding" key={i}>
                        <p>
                          <span className="check">✓</span> {f.claim}
                        </p>
                        <a href={f.source_url} target="_blank" rel="noopener noreferrer">
                          {hostOf(f.source_url) || f.source_title}
                        </a>
                      </div>
                    ))
                  ) : (
                    <p className="empty">
                      No official source confirmed anything in this notice. Treat every figure and
                      date below as unverified until the office confirms it.
                    </p>
                  )}

                  {unverified.length > 0 && (
                    <div className="caveat">
                      <h4>Not confirmed by any source we found</h4>
                      <ul>
                        {unverified.map((u, i) => (
                          <li key={i}>{u}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </>
              )}

              {tab === "document" && (
                <>
                  {notice.consequences && (
                    <>
                      <h3>If you do nothing</h3>
                      <p>{notice.consequences}</p>
                    </>
                  )}
                  {primary?.consequence && (
                    <>
                      <h3>If you miss {primary.date ? shortDate(primary.date) : "the deadline"}</h3>
                      <p>{primary.consequence}</p>
                    </>
                  )}
                  {notice.quotes.length > 0 && (
                    <>
                      <h3>The lines this came from</h3>
                      {notice.quotes.map((q, i) => (
                        <blockquote key={i}>{q}</blockquote>
                      ))}
                    </>
                  )}
                </>
              )}

              {tab === "contact" && (
                <>
                  {notice.contacts.length > 0 && (
                    <dl className="contacts">
                      {notice.contacts.map((c, i) => (
                        <div key={i}>
                          <dt>{c.label}</dt>
                          <dd>{c.value}</dd>
                        </div>
                      ))}
                    </dl>
                  )}
                  {notice.draft_reply && (
                    <>
                      <h3>A reply you can send</h3>
                      <textarea className="draft" rows={10} defaultValue={notice.draft_reply} />
                      <button
                        className="btn"
                        onClick={() => {
                          navigator.clipboard.writeText(notice.draft_reply);
                          setCopied(true);
                          setTimeout(() => setCopied(false), 2000);
                        }}
                      >
                        {copied ? "Copied" : "Copy reply"}
                      </button>
                    </>
                  )}
                </>
              )}
            </div>

            <p className="disclaimer">
              Notice2Next explains documents and cites what it checked. It is not legal advice.
              Confirm anything that carries a penalty with the office that sent your letter.
            </p>
          </section>
        </main>
      )}
    </>
  );
}
