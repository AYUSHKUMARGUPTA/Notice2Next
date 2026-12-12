# Notice2Next

**Your government letter, decoded.**

Upload a photo or PDF of a confusing government notice. Get back what it actually means,
every date you are accountable for, what to do in order, and — the part that matters —
what official sources confirm, and what they don't.

Built in one morning at the Claude Community x Tavily Build Day, Seattle.

## Why it isn't another summarizer

Anything can summarize a letter. The problem with a government notice is that getting it
wrong is expensive, and a confident wrong answer is worse than no answer.

So the pipeline verifies itself against the live web and reports its own gaps:

1. **Read** — the file goes to Claude as a native document or image block. No OCR step.
   A tool schema forces typed JSON out, with instructions never to invent a date,
   department or case number, and to quote the source letter character-for-character.
2. **Search** — a Tavily query built from the extracted jurisdiction, department and topic.
   Results are sorted so `.gov` and `.us` domains rank first.
3. **Verify** — a second Claude pass that may cite *only* those search results, and must
   list every point it could not confirm.

On the sample notice this catches things worth catching:

> **The 10-day deadline to fix the problem.** The department's page says Notices of
> Violation usually allow 30 to 60 days, so confirm the 10-day deadline with the
> department using the case number on your notice.

It also flagged that the phone number printed on the notice matches no real SDCI line, and
surfaced the actual code section governing front-setback fence height (SMC 23.44.090.H.4).

The UI leads with the deadline and keeps it pinned while you read everything else.

## Stack

- Next.js 16 (App Router), TypeScript, Tailwind 4
- Claude `claude-sonnet-5-5` via `@anthropic-ai/sdk` — document understanding and verification
- Tavily Search API — official-source retrieval
- Streaming NDJSON from the route so the UI shows real pipeline phases

## Run it

```bash
npm install
cp .env.example .env.local   # then fill both keys
npm run dev
```

```
ANTHROPIC_API_KEY=sk-ant-...
TAVILY_API_KEY=tvly-...
```

Open http://localhost:3000 and click **sample notice**. A full run takes about 40 seconds:
three sequential model calls plus a search.

## Notes

The sample notice is fictional. The department and code citations in it are real so that
source verification has something genuine to check; the property, case number, inspector
and contact details are invented.

Notice2Next explains documents and cites what it checked. It is not legal advice.
