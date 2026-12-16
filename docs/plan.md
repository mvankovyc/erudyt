# Ерудит: MVP implementation plan

**Starting point:** `D:\Projects\erudyt` is empty, so this is a new project. Node 26, npm and git are installed.
**Result:** an offline-capable Ukrainian PWA on GitHub Pages, with a new issue generated every Saturday through the OpenAI API.
**Changed from ERUDYT.md:** you now want a paid API and a scheduled backend job. The app still has no login or tracking, and manual import stays as a fallback.

## How a new issue arrives
1. A scheduled GitHub Actions job runs in a **private** `erudyt-content` repository. That repository is also the database: versioned JSON files, with no server to maintain.
2. It starts at 06:17 Prague time, leaving a buffer before 08:00 because [GitHub can delay or occasionally drop scheduled runs](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows). You can also start it by hand.
3. It reads past topics, starting with your issues 1–3 and any you imported by hand (the app syncs their numbers and titles), and picks four new ones. Science rotates between quantum physics, psychology and neuroscience.
4. OpenAI with web search writes each section separately, so one failure doesn't lose the whole issue.
5. The photo editor may search the web, but embedded photos come only from Wikimedia Commons with a confirmed licence, never from image URLs written by the model. Other finds become checked links. Creator and licence are saved with each one.
6. Checks cover the schema, working links, one correct answer per question, and a second model pass comparing claims and answers with the sources.
7. A passing issue is saved. A failing one is retried, then saved as a draft showing what needs fixing.
8. When opened online, the app downloads the new issue for offline use. «Продовжити» keeps your place.

## Build order
1. **Foundation:** React, TypeScript, Vite, Dexie, Zod, Vitest and Playwright, plus local `git init`. One versioned data contract serves both app and generator.
2. **Test logic:** eligibility, sampling, rotation and scoring as pure functions, with unit tests first, including the Chanel scenario.
3. **Vertical slice:** one illustrated lesson through both tests, with progress restored after reload.
4. **Full app:** Випуски, Теми, Повторення, manual import with editable preview, backup and restore, offline use, and two sourced «Демо» issues kept apart from your archive.
5. **Generator:** built against recorded responses, then one real issue for you to review before the schedule is turned on.
6. **Personalised revision:** the app picks weak and long-untested sections itself, offline. The Saturday job also writes fresh questions on what you missed, only from completed sections.
7. **Finish:** accessibility pass at 360–430 px, GitHub Pages workflow and README with Samsung installation.

## Privacy and cost
- **OpenAI key:** stored only as a GitHub Actions secret, never in the app or on the phone. You add it yourself.
- **Phone access:** you paste in a GitHub token limited to the content repository. It stays on the phone and out of backups. Other sites under your `github.io` address could technically read it, so avoid hosting untrusted code there.
- **Learning history:** up to ten missed questions, with the text of their steps, go to the private repository and OpenAI. You can switch this off. Topic names are always sent, so that topics don't repeat.
- **What is public:** the app code and demos. Generated issues stay in the private repository and on your devices.
- **Cost:** web search is listed at [$10 per 1,000 calls, plus model tokens](https://developers.openai.com/api/docs/pricing). I'll cap searches and retries, log usage, and report the real cost of the trial issue. Set a spending limit in OpenAI too.

## Verification
- Playwright, mobile viewport: Chanel scenario, closing mid-quiz, both routes to a lesson, bad imports, missing images, restore, new-issue download, and offline reload of the production build.
- Generator tests: repeated topics, bad answers, dead links, API failure and a rerun not creating a second issue.
- I'll report actual results and anything untested; I can't test on your physical Samsung. Creating repositories, pushing, deploying and paid API calls each wait for your go-ahead.

## Decided
- **Learning trail:** each issue is one main path with four subpaths, one per section, each in its own colour. The next step opens when the previous one is marked as read, and the next section when the previous one is finished. This replaces starting sections in any order.
- **Topics:** the most popular and best-known countries, fashion houses, painters and science concepts come first, then in descending order. Each category has up to 100 topics, ranked by how many Wikipedia languages cover them (countries also by readership). You can edit the order. When a list runs out, issues come out without that section. This replaces letting the model choose.
- **Agents:** researcher, writer, quiz maker, fact-checker and photo editor, each with its own editable instructions, model and search limit. A run can stop after the topics, research or text for you to look at, and then continue.
- **Tests:** a short test ends every section, then a test on everything read that day, then the cumulative test. The issue test from the original brief stays as an extra.
- **New issues:** an issue that passes the checks unlocks automatically every Saturday at 08:00 Prague time, without approval. Sources stay visible, with a «Повідомити про помилку» button.
- **ChatGPT Saturday task:** you'll pause it yourself once you're happy with the app. Until then the new generator's schedule stays off, and its trial issue is marked as a test so it doesn't take a real issue number. Issues from ChatGPT can still be imported by hand, and the generator will continue from your latest number and skip those topics.
