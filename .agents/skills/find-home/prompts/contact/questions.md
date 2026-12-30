# Task: write the questions

Fill the `message` part: a short message that asks the landlord the questions below, and nothing else. It is a
follow-up: the tenant has already presented themselves (in an earlier message of this conversation, or on the site),
so do not present them again. When the tenant pasted the landlord's reply below, answer to it first in one line and
leave out what it already answers.

Settings for this message:

- language: {{language}}
- copy in another language (`translation`): {{translation}}
- tone: {{tone}}
- length: {{length}} (shorter is better: only what the questions need)
- channel: {{channel}}
- pets: {{pets}}

Structure: a greeting, one line that ties the message to the listing, the questions merged and de-duplicated as a
short list (the most important first; do not repeat what an earlier message of this conversation already asked), a
thank-you and the tenant's first name.

Questions to ask (the tenant ticked these in the alerts; their wording wins when they edited it):

{{alerts}}

The tenant's usual questions for this listing:

{{questions}}

Fill `asked` with the questions the message actually contains (one short English line each), `placeholders` with
every `[placeholder]` left in the text, and `note` with anything the tenant should know before sending. Never put the
note in the message.

{{user_text}}
