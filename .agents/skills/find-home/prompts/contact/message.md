# Task: write the message

Fill the `message` part: the first message from the tenant to the landlord about this listing.

Settings for this message:

- language: {{language}}
- copy in another language (`translation`): {{translation}}
- tone: {{tone}}
- length: {{length}}
- channel: {{channel}}

Structure, in this order, each part short:

1. a greeting;
2. who the tenant is, adapted from their presentation and facts (never copied whole, nothing invented);
3. their pets, from the pet details, only what is known; when the pet status is not settled as allowed, ask clearly
   whether the pets are OK;
4. the questions below, merged and de-duplicated, as a short list or a few sentences;
5. a request to see the home (or to apply, for a queue site);
6. a sign-off with the tenant's first name.

Questions to ask (the tenant ticked these in the alerts; their wording wins when they edited it):

{{alerts}}

The tenant's usual questions for this listing:

{{questions}}

Fill `asked` with the questions the message actually contains (one short English line each), `placeholders` with
every `[placeholder]` left in the text, and `note` with anything the tenant should know before sending (for example
"the ad asks to apply through Samtrygg's chat"). Never put the note in the message.

{{user_text}}
