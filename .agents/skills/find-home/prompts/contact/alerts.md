# Task: find what to ask

Fill the `alerts` part. Read the listing above as the tenant would before writing to the landlord, and list what they
should notice or ask. At most 20 alerts, the most important first. Kinds:

- `contradiction`: two places disagree (the rent in the text and the rent field; a date in the text and the dates).
- `red_flag`: something that may rule the home out or put the tenant at a disadvantage (no pets, a preference for
  companies, students or one gender, a very short or uncertain let, a flat for sale during the let, a deposit or
  requirement that looks unusual, a room in a shared flat presented as a flat).
- `ambiguous`: the ad says something that can be read two ways ("kan diskuteras", "enligt överenskommelse",
  "ev. möbler").
- `missing`: something a tenant needs to know that the ad does not say.
- `answered`: one of the tenant's usual questions that the ad already answers. Quote where.

Look in particular for:

- what is included in the rent (electricity, heating, water, internet), when the ad does not say;
- a rent, fee or deposit in the text that differs from the fields;
- the length of the let: very short, open-ended, "until sold", an estimate rather than a guarantee, notice periods;
- pets: conditional permission ("quiet pets OK"), a refusal, or no word at all;
- a second-hand let that needs the landlord's or the association's approval, and how long that takes;
- tenant preferences or requirements: companies, students, gender, income, references, household size, non-smokers;
- the home's type: a room in a shared flat, a house share, a project with several units;
- an ad that sends you to another site or contact channel;
- a bilingual ad (write the alerts in English; the message language is chosen later);
- move-in wording ("Nu", "enligt överenskommelse") against the dates.

For each alert: `kind`, `topic`, a one-line `text`, the `evidence` quote (or "not in the ad"), and, for missing,
ambiguous and contradiction alerts, the `question` the tenant could ask, written in English, short and polite.

The tenant's usual questions marked "ask unless the ad answers it" are listed above. For each one, add an alert:
`answered` (with the quote) when the ad answers it, else `missing` with its question. Put the question's id in
`usual_question_id`. Do not add alerts for questions marked "skip".

Also give `language`, the ad's language (`sv`, `en`, `mixed` or `other`), and a `summary` of one or two lines.

{{user_text}}
