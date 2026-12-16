# Managing the issues

You can change everything here on GitHub: open a file, click the pencil, save. Changes apply from the next run. Lessons are written in Ukrainian; everything else is in English.

## Topics: `topics/`

The lists are ordered by popularity. The generator always takes the **highest subject that has not been used yet**.

- Move a line up to get the subject sooner.
- Delete a line to leave the subject out.
- Add a line in the form `- Українська назва (Original name)`.

Each category has up to 100 subjects (science: 100 in total across three fields). When a list runs out, issues come out without that section until you add new lines.

`upcoming.md` shows the next ten issues. It is updated on every run.

## Where issues are stored

| Folder | Contents |
|---|---|
| `issues/` | Finished issues for the app |
| `magazines/` | The same issues, readable on GitHub. Start with `magazines/README.md` |
| `library/` | Issues you added or edited on the phone |
| `drafts/`, `work/` | Unfinished issues and the result of every agent |
| `archive/` | The earlier version, if an issue ever had to be created again |
| `reports/` | The log and cost of every run that contacted OpenAI |

No agent can delete anything, and GitHub keeps the history of every change.

## Agents: `agents/`

| File | Role |
|---|---|
| `researcher.md` | Finds facts and sources. Nothing else may be relied on |
| `writer.md` | Writes the text, using only the researcher's facts |
| `quizmaker.md` | Writes questions, using only the finished text |
| `factchecker.md` | Works twice: first on the facts, then on the finished section with its questions and captions |
| `photoeditor.md` | Searches the web for original images, then picks photos and writes captions |

Order: researcher → fact-checker → writer → photo editor → quiz maker → fact-checker. The role files are used word for word. `agents/README.md` is a description for people; the generator does not read it.

Plain code, without AI: choosing topics, checking links, checking photo licences on Wikimedia and deciding what passes. Only photos with a confirmed licence appear in an issue; other finds become a link to the original. Previewing the coming topics is free.

## Settings: `settings.json`

- `agents`: the OpenAI model and the most searches per request for each agent.
- `maxDollars`: a run stops after spending this much. The last request may go slightly over.
- `searchMinutes`: a longer search is stopped and not repeated. What was collected before is kept.
- `corrections`: how many times a section may be corrected in one run.
- `coverage`: what every section has to cover.

## Stop and look

When you start a run by hand, choose `stop_after`:

- `topics`: only show the coming topics, free.
- `research`: collect the facts and stop.
- `text`: write the text and stop.

The result is in `work/<issue>/<category>/`. You can correct it by hand. Run again with the same `trial` setting and `none` to continue.

Every stage has its own file: `1-research.json`, `2-text.json`, `3-photos.json`, `4-quiz.json`, `5-check.json`, `6-section.json`. To have a stage done again, delete its file **and all later ones**. To change the topics of an issue that has been started, delete its whole folder.
