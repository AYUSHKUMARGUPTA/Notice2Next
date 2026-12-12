import Anthropic from "@anthropic-ai/sdk";

export const maxDuration = 60;

// Sonnet keeps a live demo under ~12s end to end. Swap to "claude-opus-5-5" for max quality.
const MODEL = "claude-sonnet-5-5";

const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

const RECORD_NOTICE = {
  name: "record_notice",
  description:
    "Record the structured decoding of a government notice so it can be shown to the recipient.",
  input_schema: {
    type: "object" as const,
    properties: {
      summary: {
        type: "string",
        description:
          "What this letter actually means, in two or three plain sentences. No jargon. Address the reader as 'you'.",
      },
      jurisdiction: {
        type: "string",
        description: "City and state that issued it, e.g. 'Seattle, WA'. Empty string if not stated.",
      },
      department: {
        type: "string",
        description: "Issuing department or office exactly as named on the notice. Empty string if not stated.",
      },
      department_basis: {
        type: "string",
        enum: ["stated", "inferred", "unknown"],
        description: "Whether the department is printed on the notice, inferred from context, or absent.",
      },
      topic: {
        type: "string",
        description:
          "Short search-friendly phrase naming the underlying matter, e.g. 'unpermitted fence code violation appeal'.",
      },
      deadlines: {
        type: "array",
        description: "Every date the reader is accountable for, earliest first.",
        items: {
          type: "object",
          properties: {
            date: { type: "string", description: "ISO date YYYY-MM-DD, or empty string if only relative." },
            raw: { type: "string", description: "How the date appears on the notice, e.g. 'within 30 days of service'." },
            what: { type: "string", description: "What must happen by then, in plain language." },
            consequence: { type: "string", description: "What happens if this date is missed." },
          },
          required: ["date", "raw", "what", "consequence"],
        },
      },
      actions: {
        type: "array",
        description: "Ordered next steps, most urgent first. Each is one imperative sentence.",
        items: { type: "string" },
      },
      documents: {
        type: "array",
        description: "Documents or evidence the reader will likely need to gather.",
        items: { type: "string" },
      },
      contacts: {
        type: "array",
        description: "Phone numbers, emails, addresses, case numbers printed on the notice.",
        items: {
          type: "object",
          properties: {
            label: { type: "string" },
            value: { type: "string" },
          },
          required: ["label", "value"],
        },
      },
      consequences: {
        type: "string",
        description: "What happens overall if the reader does nothing at all.",
      },
      quotes: {
        type: "array",
        description:
          "Up to three short verbatim lines copied exactly from the notice that carry the obligation. Must appear in the document.",
        items: { type: "string" },
      },
      draft_reply: {
        type: "string",
        description:
          "A short, polite draft email the reader could send to the department to respond or ask for clarification. Use [square brackets] for anything the reader must fill in.",
      },
    },
    required: [
      "summary", "jurisdiction", "department", "department_basis", "topic",
      "deadlines", "actions", "documents", "contacts", "consequences", "quotes", "draft_reply",
    ],
  },
};

const EXTRACT_PROMPT = `You decode confusing government mail for people who are worried about it.

Read the notice and record it by calling the record_notice tool. You must call that tool; do not reply in prose.

Rules:
- Plain language a 12-year-old could follow. No legal jargon, no citation numbers in the summary.
- Never invent a date, a department, a phone number or a case number. If it is not in the document, leave the field empty and say so.
- Do not reassure and do not alarm. State what is true.
- Quotes must be copied character-for-character from the document.
- Today's date is ${new Date().toISOString().slice(0, 10)}. Use it to resolve relative deadlines like "within 30 days".`;

const VERIFY_PROMPT = `You are checking a decoded government notice against official web sources.

You will get the decoded notice and search results from official sources.

You must call the record_findings tool; do not reply in prose. Using ONLY the search results, record up to four findings that help the reader act. Prefer: the real procedure for responding, the real appeal window, the correct office, and the real consequence of not responding.

For each finding, quote or closely paraphrase the source and give its URL. If the search results do not support a point, do not make that point. It is correct and useful to return fewer findings, or none.`;

const RECORD_FINDINGS = {
  name: "record_findings",
  description: "Record what official sources confirm about how to respond to this notice.",
  input_schema: {
    type: "object" as const,
    properties: {
      findings: {
        type: "array",
        items: {
          type: "object",
          properties: {
            claim: { type: "string", description: "One sentence the reader can act on." },
            source_url: { type: "string", description: "URL from the supplied search results only." },
            source_title: { type: "string" },
          },
          required: ["claim", "source_url", "source_title"],
        },
      },
      unverified: {
        type: "array",
        description: "Points from the notice that official sources did not confirm. Be honest here.",
        items: { type: "string" },
      },
    },
    required: ["findings", "unverified"],
  },
};

async function tavily(query: string) {
  const res = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${process.env.TAVILY_API_KEY}`,
    },
    body: JSON.stringify({
      query,
      search_depth: "advanced",
      max_results: 6,
      include_answer: false,
    }),
  });
  if (!res.ok) throw new Error(`Tavily ${res.status}: ${await res.text()}`);
  const json = await res.json();
  const results = (json.results ?? []).map((r: { title: string; url: string; content: string }) => ({
    title: r.title,
    url: r.url,
    content: r.content,
  }));
  // Official domains first, so the verify pass reaches for them before a blog or a law firm.
  const official = (u: string) => {
    try {
      const h = new URL(u).hostname;
      return h.endsWith(".gov") || h.endsWith(".us") || h.includes(".gov.");
    } catch {
      return false;
    }
  };
  return results.sort(
    (a: { url: string }, b: { url: string }) => Number(official(b.url)) - Number(official(a.url)),
  );
}

function toolResult(msg: Anthropic.Message, name: string) {
  const block = msg.content.find((b) => b.type === "tool_use" && b.name === name);
  if (block && block.type === "tool_use") return block.input as Record<string, unknown>;

  // Fallback: this model picks its own tool_choice, so accept a JSON object in text too.
  const text = msg.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("\n");
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = (fenced ? fenced[1] : text).trim();
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start !== -1 && end > start) {
    try {
      return JSON.parse(candidate.slice(start, end + 1)) as Record<string, unknown>;
    } catch {
      /* fall through */
    }
  }
  throw new Error(`Model did not return ${name} data`);
}

export async function POST(req: Request) {
  const body = await req.json();
  const { fileBase64, mediaType, text } = body as {
    fileBase64?: string;
    mediaType?: string;
    text?: string;
  };

  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: unknown) =>
        controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));

      try {
        if (!process.env.ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY is not set");

        // --- Phase 1: read the notice -------------------------------------
        send({ phase: "extract", status: "start" });

        let docBlock: Anthropic.ContentBlockParam;
        if (text) {
          docBlock = { type: "text", text: `Notice text:\n\n${text}` };
        } else if (fileBase64 && mediaType === "application/pdf") {
          docBlock = {
            type: "document",
            source: { type: "base64", media_type: "application/pdf", data: fileBase64 },
          };
        } else if (fileBase64 && mediaType) {
          docBlock = {
            type: "image",
            source: {
              type: "base64",
              media_type: mediaType as "image/png" | "image/jpeg" | "image/webp" | "image/gif",
              data: fileBase64,
            },
          };
        } else {
          throw new Error("Send either a file or notice text");
        }

        const extractMsg = await anthropic.messages.create({
          model: MODEL,
          max_tokens: 3000,
          system: EXTRACT_PROMPT,
          tools: [RECORD_NOTICE],
          tool_choice: { type: "auto" },
          messages: [{ role: "user", content: [docBlock] }],
        });

        const notice = toolResult(extractMsg, "record_notice");
        send({ phase: "extract", status: "done", notice });

        // --- Phase 2: find official sources -------------------------------
        const jurisdiction = String(notice.jurisdiction ?? "").trim();
        const department = String(notice.department ?? "").trim();
        const topic = String(notice.topic ?? "").trim();
        const query = [jurisdiction, department, topic, "how to respond deadline appeal official"]
          .filter(Boolean)
          .join(" ");

        send({ phase: "sources", status: "start", query });

        let results: { title: string; url: string; content: string }[] = [];
        try {
          results = await tavily(query);
          send({ phase: "sources", status: "done", results });
        } catch (err) {
          send({ phase: "sources", status: "error", message: String(err) });
        }

        // --- Phase 3: verify against those sources ------------------------
        if (results.length > 0) {
          send({ phase: "verify", status: "start" });
          try {
            const verifyMsg = await anthropic.messages.create({
              model: MODEL,
              max_tokens: 2000,
              system: VERIFY_PROMPT,
              tools: [RECORD_FINDINGS],
              tool_choice: { type: "auto" },
              messages: [
                {
                  role: "user",
                  content: [
                    {
                      type: "text",
                      text: `Decoded notice:\n${JSON.stringify(
                        { summary: notice.summary, deadlines: notice.deadlines, actions: notice.actions },
                        null,
                        2,
                      )}\n\nSearch results:\n${JSON.stringify(results, null, 2)}`,
                    },
                  ],
                },
              ],
            });
            send({ phase: "verify", status: "done", ...toolResult(verifyMsg, "record_findings") });
          } catch (err) {
            send({ phase: "verify", status: "error", message: String(err) });
          }
        }

        send({ phase: "done" });
      } catch (err) {
        send({ phase: "error", message: err instanceof Error ? err.message : String(err) });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" },
  });
}
