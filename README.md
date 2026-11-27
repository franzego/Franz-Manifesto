# Franz Manifesto

Ideas, implementations, and the things I read along the way — built with Astro and Markdown.

## Local Development

Requires Node 22 (see `.nvmrc`):

```bash
npm install
npm run dev
```

Build static output to `dist/` and preview locally:

```bash
npm run build
npm run preview
```

## Writing a New Post

Create a Markdown file in `src/content/writing/<slug>.md`:

```markdown
---
title: "Your Post Title"
date: 2026-11-28
thesis: "A one-line summary shown in the stream and beneath the article title."
readingRef: "Exact title from src/data/reading.json (optional)"
draft: false
---

Write standard Markdown, fenced code blocks, and LaTeX math (`$inline$` or `$$display$$`).
```

## Adding to the Reading Log

Append an object to `src/data/reading.json`:

```json
{
  "type": "papers",
  "month": "2026-11",
  "t": "Paper or Article Title",
  "by": "Author, Year",
  "url": "https://...",
  "reads": 1,
  "built": true,
  "postSlug": "your-post-slug"
}
```

- `type`: `"papers"` | `"articles"` | `"blogs"`
- `postSlug` (optional): links the entry directly to `src/content/writing/<postSlug>.md`.

## Deployment

Pushing to `main` triggers `.github/workflows/deploy.yml` to build with `BASE_PATH=/Franz-Manifesto` and deploy to GitHub Pages.
