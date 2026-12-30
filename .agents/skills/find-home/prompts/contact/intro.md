# Task: write a simple first message

Fill the `message` part: a short first message from the tenant to the landlord about this listing. It presents the
tenant, says they are interested, and leaves the next step to the landlord. It asks nothing at all, whatever the pitch
setting: landlords pass over a first message full of questions. The questions come later, in their own message, if the
tenant asks for one.

Settings for this message:

- language: {{language}}
- copy in another language (`translation`): {{translation}}
- tone: {{tone}}
- length: {{length}} (stay at the short end: this message is a presentation, not an application)
- channel: {{channel}}
- pets: {{pets}}
- pitch: {{pitch}}

Structure, in this order, each part short:

1. a greeting;
2. that the tenant is interested in this home, with one or two concrete things from the ad they like (never invented, and
   never a drawback, a condition or something the home lacks);
3. who the tenant is, adapted from their presentation and facts (never copied whole, nothing invented); the job
   first, with the permanent employment when the facts give it;
4. the pets only as the pets setting above says;
5. one closing sentence: the tenant would gladly come and see the home if the landlord is interested in their
   application (Swedish, for example: "Om min ansökan är av intresse kommer jag gärna på visning."). An offer, never a
   request or a question: no "could I come", no asking for a day or a time;
6. a sign-off with the tenant's first name.

When the facts are said, go to the closing sentence: a message shorter than the length setting is right, padding is not.

Leave `asked` empty (the message asks nothing), fill `placeholders` with every `[placeholder]` left in the text, and
`note` with anything the tenant should know before sending. Never put the note in the message.

{{user_text}}
