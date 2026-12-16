# Ерудит weekly workflow

Load each role file as that agent’s system instructions. The Markdown files describe behaviour. Your framework supplies the model, tools, stored history, routing and JSON parsing. The packet names below can be in-memory objects. Keep a separate workspace for each issue and revision.

## Example run input

```json
{
  "issueId": "erudyt-04",
  "number": 4,
  "publicationDate": "2026-12-19",
  "timezone": "Europe/Prague",
  "revision": 1,
  "archive": ["erudyt-01.json", "erudyt-02.json", "erudyt-03.json"],
  "requestedTopics": {},
  "minutesPerSection": 30
}
```

Resolve archive filenames to actual content before invoking agents. Supply the production import schema when available. Pass this run input to every role. Give researcher and factchecker independent web access, photoeditor web and image inspection, and factchecker a JSON validator. Provide the factchecker with the other roles’ output specifications as reference data. Do not grant publication permissions to content agents.

## Route each run

1. researcher → research.json → factchecker in research mode. Continue only on pass.
2. writer receives the approved research and produces draft.json and trace.json.
3. photoeditor receives research, draft and trace → media.json. quizmaker receives all these packets and history → quiz.json.
4. writer receives all packets and assembles erudyt-NN.json and magazine.md. Keep internal audit fields out of both.
5. factchecker receives all packets and both outputs in release mode. Only a release pass makes that revision eligible for import. Archive the issue and science discipline only after successful publication.

On blocked, retain the draft and surface the missing dependency. On revise, send findings to the named owner. Rebuild downstream outputs after changes. For example, a corrected painting attribution requires new caption and quiz checks. After two failed correction rounds, stop for human review. Keep the existing published issue intact.

## First-run checks

With the sample history expect a fresh quantum physics concept and three new cultural subjects. Expect four 30-minute sections and at least 20 current questions. A missing image licence should lead to a verified original link. A false answer key, a broken step reference or an unverified current appointment must prevent release. When the archive is unavailable, the researcher can avoid known repeats but the quiz maker must skip unsupported review items.
