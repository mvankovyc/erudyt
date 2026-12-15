# Build Ерудит — my personal weekly learning app

Claude Code, implement a working app in this repository. Inspect the project first, preserve unrelated work and follow existing conventions. If empty, scaffold it. Continue through implementation, tests and a production build. Give me the commands to run it and a short guide to installing it on my Samsung Android phone. Do not deploy publicly or change my ChatGPT task.

## What I want to do on my phone

On Saturday morning I receive a Ukrainian educational magazine in ChatGPT. I want to add it once, study it in short sessions throughout the week, then remember it months later. Keep the depth of an adult magazine. Borrow the short learning steps, immediate feedback and visible progress of a language learning app. Give Ерудит its own visual identity.

Use Ukrainian throughout the interface, explanations, errors and sample content. Use Europe/Prague for dates. Keep original titles and proper names alongside Ukrainian where useful.

## The first minute

Open directly to the latest imported issue. Show its cover photo, issue number, publication date, theme and progress such as “2 з 4 розділів”. If I have an unfinished session, put “Продовжити” first with its exact issue, subject and next step. A newly imported issue must never displace my saved place.

Use three bottom tabs.

- **Випуски** — newest first, with “Додати випуск”, four subject cards per issue, estimated minutes, status, and both test buttons. Let me open any issue in any order.
- **Теми** — browse all countries, fashion houses, artists or science concepts across issues. Search Ukrainian titles and original names. Both views open the same lesson and share progress.
- **Повторення** — resume a test, start cumulative practice, revisit mistakes, see recent scores and jump back to the exact lesson behind an answer.

Use warm paper, dark ink, a deep teal accent, generous margins and editorial photography. Make the primary action reachable with one thumb. At 360–430 px wide avoid horizontal scrolling, keep controls at least 44 px, support text zoom, high contrast, keyboard focus, reduced motion and screen readers. Never rely on colour alone. Avoid timers, lives, mandatory streaks and leaderboards.

## Preserve the weekly magazine

One issue has four sections. Budget about 30 minutes per section including illustrations, further reading and practice. Split each into roughly five short steps at natural headings. Preserve long explanations in readable paragraphs. Let me expand images, follow citations, go back and resume at the last step. Save on every step. Opening a page does not mark it learned. The last step has an explicit “Завершити розділ” action.

| Section | Required material |
| --- | --- |
| Країна | Map, capital, flag and symbolism, geography, history, government, leaders and division of power, economy, culture and surprising facts |
| Модний дім | Founder, timeline, signature collections, visual cues, creative direction, trends and real garment or runway photographs |
| Художник | Life and historical context, movement, 3–5 works with images or museum links, how to recognise the style in a specific detail |
| Наука | Rotate quantum physics, psychology and neuroscience. Include a plain explanation, example, experiment, practical meaning and common misconception |

Use the issue number as the weekly unit, independent of the calendar week. Known topics for matching imports and testing follow. These are titles only. Never present invented text as an original issue.

| Issue | Country | Fashion | Art | Science |
| --- | --- | --- | --- | --- |
| 1 · 30.11.2026 | Швейцарія | Dior | Клод Моне | Квантова суперпозиція |
| 2 | Сінгапур | Chanel | Густав Клімт | Когнітивні упередження |
| 3 · 12.12.2026 | Нідерланди | Prada | Ян Вермеєр | Нейропластичність |

## Two tests after every finished section

Immediately offer **Тест за випуском**. Its results lead directly to **Тест за всіма випусками**. Let me defer either and return later. Reading completion, weekly results and cumulative results are separate. A low score never blocks learning.

1. Weekly means the issue I am studying, even in the archive. Use only its completed sections. Include the newly finished section and at least one question from each other completed section. Draw up to five questions initially. When all four sections are complete, offer a full weekly test of up to twelve, balanced across all four. Keep partial scores distinct from full scores.
2. Cumulative means every completed section across every issue, including the one I just finished. Default to ten questions. Guarantee representation of both the selected issue and another issue when available. Rotate least recently tested sections first, favour missed questions within each, and avoid the preceding weekly questions when alternatives exist. Also offer “Повне повторення” with one question per completed section, in resumable batches of ten. Show coverage, for example “Охоплено 8 із 12 розділів”.
3. If only one section exists, explain the overlap and use fresh questions where possible. With a small bank, shorten the test. Never duplicate a question within an attempt or use unread content to fill it. If no eligible questions exist, explain how to add them. Flag any completed section lacking questions in coverage counts.
4. Ask one question per screen. Support single choice, including photo identification. Shuffle choices by stable ID. Require “Перевірити” before revealing the answer. Show a short explanation, linked lesson step and source, then “Далі”. Keep image credits accessible without giving away the answer in the prompt. Provide an equivalent nonvisual question for visual items.
5. Freeze question IDs, revisions and option order at start. Save answers immediately and prevent double scoring. Display correct count, total and percentage. Keep first answers for scoring. Retry mistakes separately and clear a mistake after a later correct answer. Preserve attempt history.

**Example acceptance scenario.** I completed all of issue 1 and only Chanel in issue 2. The weekly test for issue 2 contains Chanel alone. Full review covers five sections. Singapore, Klimt and cognitive biases cannot appear. After I finish Klimt, the next weekly test covers Chanel and Klimt and full review covers six sections. An in-progress test keeps its original questions.

## How Saturday content gets in

Build a manual import that works on the phone without a paid API or code change. My existing ChatGPT task runs Saturday at 08:00 Prague time. It stays separate. Do not assume access to chat history, scrape ChatGPT, or simulate synchronisation.

- Accept pasted Markdown or plain text and a structured JSON file. Show an editable preview with issue number, date, theme, four section boundaries, steps, images, sources, questions and answer key. Recognise Ukrainian headings and numbered answers. Let me split or move blocks and fix a mismatched answer manually. Keep unparsed text in a draft.
- Chat output may include custom tags such as `<AsyncImage query="..." />`, grid wrappers and opaque citation tokens. Never execute them. Preserve image queries as search hints and mark unresolved references. A query is not a photograph. Provide fields to attach a phone image or direct HTTPS image URL and its credit, and to replace a citation with a real link.
- Separate quizzes and answer keys from reading text. Map each question to one taught step. Route recap questions to their original section only when identified. Otherwise hold for review. Do not guess missing answers. Allow draft saving at any point. Require four sections with readable steps, linked sources and at least one validated question each for publication. Warn about missing visuals. Show the exact fields to fix.
- Offer a one-tap **Скопіювати запит** for ChatGPT. Generate a self-contained Ukrainian conversion prompt from the actual JSON schema. It should ask ChatGPT to convert the issue in that conversation, preserve explanations, provide at least five distinct questions per section with plausible distractors, explanations and step references, and leave unverifiable media or sources flagged. Include a downloadable example JSON and test its round trip. This gives me an easier alternative to editing raw text.
- Detect duplicates by issue number and stable IDs. Preview changes before merging, make identical imports a no-op, retain unchanged progress and past results. Flag materially changed learned steps for rereading. Never silently overwrite a different issue.

## Photos and evidence

Show photos alongside the passage they explain. Include a short Ukrainian caption, descriptive alt text, creator, credit link and usage terms where known. Use verified museum collections, official archives, reputable scientific publications and official institutions. Prefer reusable images. For restricted works use a clearly labelled link to the original. Never fabricate a citation, image URL or credit. Date changing claims and phrase quiz questions “станом на …” using the issue date.

Use inline numbered links and a “Джерела та додаткові матеріали” list per section. Preserve the reading position on return. Broken images should leave the caption and source link visible. Cache permitted media where possible and show which items need internet.

## Implementation defaults

For a new project use React, TypeScript, Vite, an installable PWA manifest with original icons, a service worker, IndexedDB with Dexie, and Zod for runtime validation. Keep one local profile. No login, backend, tracking or embedded secrets. Cache the app shell for offline reading and tests after first load. Store imported data and attached photos locally. Explain that clearing browser storage can erase data. Implement versioned backup and restore including photos, drafts, attempts and progress, with validation and confirmation before replacement.

Keep selection and scoring as pure functions with injectable randomness. Use one versioned data contract for the editor, converter prompt, import and fixtures. Model at least the following relationships.

- Issue → stable ID, number, publication date, title, revision, sections.
- Section → ID, topic enum, title, minutes, ordered steps, media, sources, questions.
- Step → ID, heading, safe Markdown, media IDs and source IDs.
- Question → ID, revision, step ID, prompt, optional media ID, choices with IDs, correct choice ID, explanation and source IDs.
- Progress → section ID, last step, completed steps and completion timestamp.
- Attempt → mode, scope, frozen questions, answers, current index, timestamps, coverage and score.

Validate uniqueness and all references, including exactly one correct option. Sanitize Markdown, reject executable URLs and unsafe files, and use atomic writes. Keep demo data separate from real progress.

## Deliver and verify

1. Build a usable vertical slice first, from opening one illustrated lesson through both tests and restoring progress after reload. Then finish the archive, topic browser, import, backup and offline experience.
2. Include two clearly labelled compact demo issues with four sections each, real sourced photos, working references and enough questions to demonstrate both modes. Keep examples separate from the real archive. If network access prevents verification, document exactly what remains unverified and use local test fixtures for automated tests.
3. Run unit tests for eligibility, sampling, rotation, small banks, scoring, changed revisions and duplicate imports. Use Playwright with a mobile viewport for the Chanel scenario, closing mid-quiz, loading an issue through both tabs, malformed imports, missing images, backup restoration and offline reload of the production build.
4. Run type checking, tests and production build. Fix failures. Report actual results and anything untested. Include a README with Windows PowerShell commands, HTTPS hosting options for phone installation, Saturday import instructions, backup steps and how to add a new issue without redeploying. Keep personal issues out of any public bundle.
