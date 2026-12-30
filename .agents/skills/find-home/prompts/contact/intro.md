# Task: write a simple first message

Fill the `message` part: a short first message from the tenant to the landlord about this listing. It presents the
tenant and says they are interested. It asks no questions about the home: landlords pass over a first message full
of questions. The questions come later, in their own message, if the tenant asks for one.

Settings for this message:

- language: {{language}}
- copy in another language (`translation`): {{translation}}
- tone: {{tone}}
- length: {{length}} (stay at the short end: this message is a presentation, not an application)
- channel: {{channel}}
- pets: {{pets}}

Structure, in this order, each part short:

1. a greeting;
2. that the tenant is interested in this home, with one concrete detail from the ad that fits them (never invented);
3. who the tenant is, adapted from their presentation and facts (never copied whole, nothing invented);
4. the pets only as the pets setting above says;
5. a request to see the home (or to apply, for a queue site);
6. a sign-off with the tenant's first name.

Fill `asked` with the requests the message contains (usually only the viewing), `placeholders` with every
`[placeholder]` left in the text, and `note` with anything the tenant should know before sending. Never put the note
in the message.

{{user_text}}
