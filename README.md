# Ерудит

A personal weekly learning app in Ukrainian. It is a website that installs on an Android phone and works offline.

- **Trail:** every issue is one main path with four coloured subpaths, one per section. A step opens when you mark the previous one as read, and a section opens when you finish the previous one.
- **Tests:** a short test after each section, a test on everything you read today, then a cumulative test.
- **Your data stays on your device.** There is no account or tracking.

## Run it on Windows

You need [Node.js](https://nodejs.org/) 24 or newer. In PowerShell:

```powershell
cd D:\Projects\erudyt
npm install
npm run dev
```

Open `http://localhost:5173/erudyt/`. Choose «Переглянути демо-випуски» to see two sample issues. They are kept apart from your own archive.

Checks:

```powershell
npm run typecheck
npm test
npx playwright install chromium   # first time only
npm run e2e
npm run build
```

## Put it online with GitHub Pages

A phone can install the app only from an `https://` address.

1. Create a GitHub repository named `erudyt`. On a free plan it must be public. It contains only the app and demo issues.
2. Commit this folder and push it to the repository.
3. In the repository, open **Settings → Pages** and set **Source** to **GitHub Actions**.
4. Open **Actions → Publish app → Run workflow**. It runs every check, then publishes.
5. Your address is `https://YOUR-NAME.github.io/erudyt/`.

Keep this address. Saved data belongs to it, so after a move you need a backup and restore. Other sites under the same `github.io` name can technically read the app's data, so do not host code you do not trust there.

Any other static HTTPS host also works. Build with the matching path first, for example `$env:ERUDYT_BASE = '/'; npm run build`, then upload `dist`.

## Install it on a Samsung phone

1. Open the address in **Chrome**.
2. Tap **⋮ → Add to Home screen → Install**.
3. Open Ерудит from its icon once while online. After that, saved issues work offline.

In **Samsung Internet**, use the menu and choose **Add page to → Home screen**. Pick one browser and stay with it, because each keeps its own data.

## Automatic Saturday issues

A job in a second, **private** repository writes each issue with the OpenAI API. The app downloads it and opens it on Saturday at 08:00 Prague time.

1. Create a **private** repository named `erudyt-content`.
2. Copy everything in `content-template` into it, including the hidden `.github` folder, and push.
3. In **Settings → Secrets and variables → Actions**, add the secret `OPENAI_API_KEY`. Set a spending limit in your OpenAI account too.
4. Open **Actions → Weekly issue → Run workflow** and leave **trial** switched on. The log ends with the approximate cost.
5. Create a [fine-grained GitHub token](https://github.com/settings/personal-access-tokens/new). Give it access to **only** `erudyt-content`, with **Contents: Read and write**.
6. In the app, open «Налаштування та дані», then enter `YOUR-NAME/erudyt-content` and the token.
7. Read the trial issue. You can delete it from its page.
8. When you are happy, pause your ChatGPT task. Then remove the `#` from the three schedule lines in `generate.yml`.

Good to know:

- The job starts at 06:17. GitHub sometimes delays or skips scheduled runs; if an issue is missing, run the workflow by hand with **trial** switched off. On any day from Sunday to Friday it creates the issue for the Saturday before, which opens as soon as the app downloads it. If that issue already exists, nothing happens.
- An issue that fails its checks is not published. It is saved in `drafts` with a list of problems, and the workflow shows as failed. Running it again continues from the last saved stage.
- A team of agents writes each section: researcher, fact-checker, writer, photo editor, quiz maker, then the fact-checker again. The writer may use only the researcher's facts, and plain code decides what passes.
- You control it from `erudyt-content`: the order of topics (`topics/`), each agent's instructions (`agents/`), and models, searches and the spending limit (`settings.json`). Its README explains how, in Ukrainian.
- Topics come from lists ordered by popularity, highest first. Nothing is repeated.
- The checks cover structure, links, answers and a second fact review. They reduce mistakes but cannot rule them out, so sources stay visible.
- Nothing is lost: every issue stays in `issues`, with a readable copy in `magazines`. Issues you add or edit on the phone are copied to `library`, only if the repository is private, and come back after a reinstall. Reading progress, test results and your own photos are only in the backup file.
- The app sends topic names to `erudyt-content`. If you allow it, it also sends up to ten questions you missed with the text of their steps, and OpenAI uses them to write new questions.
- When the token expires, create a new one and paste it into the same place.

## Add an issue by hand

No new version of the app is needed.

1. Open «Додати випуск» and tap «Скопіювати запит».
2. Paste it into the ChatGPT conversation that contains the issue.
3. Copy the reply, paste it into the app and tap «Перевірити випуск».
4. Save, or choose «Редагувати перед збереженням» to fix text, sources, questions or photos.

You can also paste the plain magazine text. The app splits it into a draft, and anything unclear waits for you to place it. Drafts are saved automatically.

## Backup

Clearing browser data or uninstalling the app can erase everything. In «Налаштування та дані»:

- **Back up:** tap «Завантажити резервну копію» and keep the file somewhere safe. It includes issues, photos, drafts, progress and test results, but not the GitHub token.
- **Restore:** choose the file and confirm. This replaces everything in the app.
