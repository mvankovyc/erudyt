# Ерудит

Personal weekly learning app: a Ukrainian, offline-capable PWA for an Android phone.

- `docs/ERUDYT.md` is the original brief. Keep it unchanged.
- `docs/plan.md` is the approved plan. Where they differ, the plan wins (OpenAI generator, GitHub hosting).

## Approved stack

- **App:** React, TypeScript (strict), Vite, React Router with hash routes, `react-markdown` + `remark-gfm`
- **Storage:** IndexedDB through Dexie. No app server, login or tracking
- **Validation:** Zod
- **Offline:** `vite-plugin-pwa` (Workbox)
- **Tests:** Vitest with `fake-indexeddb`; Playwright with a mobile viewport
- **Hosting:** GitHub Pages, published by a manually started GitHub Actions workflow
- **Generator:** Node + TypeScript with the OpenAI API, scheduled in GitHub Actions. Issues are stored as JSON in a private `erudyt-content` repository

Ask before adding a dependency or replacing anything listed here.

## Commands

- `npm run dev`: local app
- `npm run typecheck`, `npm test`, `npm run e2e`: checks
- `npm run build`: type check and production build

## Where things live

- `src/contract/`: the versioned data contract
- `src/quiz/`: test selection, attempts and scoring
- `src/data/`: database, progress and import
- `src/ui/`: screens and components
- `src/fixtures/`: synthetic data for automated tests only
- `generator/`: the Saturday job (`npm run generator:build`)
- `content-template/`: files for the private `erudyt-content` repository, including the default agent instructions, settings and topic lists
- `src/demo/`: the two public demo issues
- `e2e/`: Playwright tests

## Rules that must hold

- **One contract.** App, import, ChatGPT prompt, fixtures and generator all use `src/contract/schema.ts`. A breaking change bumps `CONTRACT_VERSION` and adds a migration. Never edit a released Dexie version; add a new one.
- **Quiz logic stays pure.** Pass randomness and time in as arguments. No database or React imports in `src/quiz/`.
- **Only read material is tested.** The daily test uses steps marked as read that day (Prague time); every other test uses completed sections. Unread content never fills a short test.
- **The trail is sequential.** Each issue is one main path with four subpaths, one per section. A step opens when the previous one is marked as read, and a section opens when the previous one is finished. Sections already started stay open. Issues can be started in any order, and test scores never block reading.
- **Tests follow one order:** section → day → cumulative. The issue test is an extra.
- **Each section has its own colour,** always repeated by an icon, label or mark.
- **Started tests are frozen.** The first answer counts and past attempts are never rewritten.
- **Opening is not learning.** Only «Завершити розділ» completes a section, and a new issue never displaces the saved place.
- **Imports are safe.** Identical imports do nothing, a different issue is never silently overwritten, and related writes share one transaction.
- **Issues unlock on Saturday at 08:00 Europe/Prague**, without manual approval.
- **Agents never approve their own work.** Choosing topics, checking links and photo licences, and deciding what passes are plain code, without a model. The photo editor searches the web, but only photos with a licence confirmed on Wikimedia are shown; other finds become checked links. Each agent's model is set in `settings.json`, with a cheaper one for quizzes. The writer uses only the researcher's facts, and the quiz maker only the text.
- **The owner's agent files are used word for word.** `CONNECTION` in `generator/agents.ts` says how each role is connected; never edit the owner's files to fit the code.
- **Two checkpoints:** the fact-checker accepts the research before the writer starts, then the finished section.
- **No issue is ever lost.** The generator never deletes or overwrites a published issue. Issues added or edited on the phone are copied to `library/`, and only into a private repository.
- **Topics come from ranked lists,** most popular first, never from a model. The owner's files in `erudyt-content` override the defaults in `content-template/`.
- **A topic list that runs out shortens the issue.** Only generated and trial issues may have fewer than four sections.
- **A search longer than 5 minutes is stopped** and not repeated (`searchMinutes`).
- **Every generator run has a spending limit,** and each agent's result is saved so that a run can stop and continue.
- **Demo data uses its own database.**

## Content

- **Lessons are stories.** They narrate interesting facts and never give the reader a task, a puzzle or a command. Quizzes are the only exercises. `commandsIn` in `generator/section.ts` checks this.
- Lessons are in Ukrainian. On the generator side everything else is in English: reports, logs, prompts, research notes, settings and guides.
- The app's interface text, errors and sample content are in Ukrainian. Keep original names alongside where useful.
- Never invent a source, citation, image URL, credit or licence. Mark anything unverified as unresolved.
- Never present sample text as an original issue.

## Security and privacy

- This repository may be public. Never commit keys, tokens, personal issues, photos or backups.
- The OpenAI key exists only as a GitHub Actions secret and never reaches the app bundle.
- The phone's GitHub token stays on the device and is excluded from backups and logs.
- Treat imported and generated content as untrusted: validate it, allow only `https:` links, and never render raw HTML.

## Engineering practices

- Build in small working slices. Add tests with each behaviour, and a regression test with each bug fix.
- Run type check, unit tests and build before calling work done; run Playwright when a user flow changes. Report failures and untested parts plainly.
- Fix causes rather than silencing them: no `any`, `@ts-ignore`, skipped tests or weakened assertions to get a pass.
- Prefer simple, readable code and existing helpers. Comment on why, not what.
- Automated tests never call paid APIs or depend on live websites.
- Accessibility is part of done: no horizontal scroll at 360 px, 44 px controls, keyboard focus, screen reader labels, reduced motion, and never colour alone.
- Commit, push, deploy, create repositories or make paid API calls only when the user asks.
