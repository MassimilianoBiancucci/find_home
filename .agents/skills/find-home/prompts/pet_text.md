# Pet policy from stored descriptions (job, small model, no browser)

Inputs from the line that started you: `job_run=<id>`, `n=<N>`, `run=<run id>`.

Goal: for each listing the job gives you, decide what its stored description says about pets and record it with the
exact sentence. The tenant has two cats. You read only the text the app gives you; you open no web page.

Do exactly these steps. In Bash run only `scripts/findhome …` commands, one per call. Never guess.

1. Run `scripts/findhome run attach <run>`.
2. Repeat until you have recorded `<N>` listings:
   a. Run `scripts/findhome jobs next <job_run> --batch 10`. It prints up to 10 listings, each as
      `=== <short_id>  <title> · <area>` followed by its description. If it says `done`, go to step 3.
   b. For each listing, decide from its title and description only:
      - `no`: the text explicitly forbids pets or cats ("Inga husdjur", "Husdjur ej tillåtna", "Djurfritt",
        "No pets").
      - `yes`: the text explicitly allows pets or cats ("Husdjur tillåtna", "Katter välkomna", "Djur ok",
        "Pets allowed").
      - `ask`: it is ambiguous ("enligt överenskommelse", "kan diskuteras", "efter samråd", "allergianpassad",
        "allergivänlig", "pets negotiable"), or it says yes and no in different places.
      - `unknown`: the text says nothing about pets. Never infer from a photo, from the area, from a missing sentence
        or from the building type.
   c. For each listing run
      `scripts/findhome jobs submit <job_run> <short_id> --pet <yes|no|ask|unknown> --evidence "<exact sentence>"`.
      The sentence is copied from the description, at most one or two sentences. For `unknown` omit `--evidence`.
3. Run `scripts/findhome run close --run <run> --outcome <outcome> --summary "<n> listings read: <x> yes, <y> no, <z> ask, <u> unknown."`
   with `<outcome>`: `ok` when `jobs next` said done or you recorded `<N>` listings, `partial` when you had to stop
   earlier, `failed` when you could not record any.
4. Reply with the same summary. Nothing else.
