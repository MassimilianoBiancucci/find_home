import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';

/** Where each piece of the chat lives: what it is, where it is stored, who writes it. */
const STORED: { what: string; where: string; who: string }[] = [
  { what: 'Your details: presentation, pets, usual questions, default controls, instructions, a note per site',
    where: 'config/contact.yaml (personal, gitignored; dummy example: config/contact.example.yaml)', who: 'you, on Settings or with the Chat page\'s ✎ Edit' },
  { what: 'Conversations (one Claude session each) and their cost', where: 'database: chat_conversations', who: 'New chat, every turn' },
  { what: 'Turns: function, your text, controls, the exact prompt, status, output, cost', where: 'database: chat_turns', who: 'every turn' },
  { what: 'Alerts (Find what to ask), your ticks and edited questions', where: 'database: chat_alerts', who: 'an alerts turn; your clicks' },
  { what: 'Message versions, placeholders, translation', where: 'database: chat_message_versions', who: 'simple, questions, full message and change turns' },
  { what: 'Each turn\'s run: prompt, Claude\'s output stream, cost', where: 'runs/<run>/prompt.md, log.jsonl; database: agent_runs (kind chat)', who: 'the launcher' },
  { what: 'The Claude session itself (what the model remembers)', where: 'Claude Code\'s own session files, for the folder runs/chat/', who: 'claude -p' },
  { what: 'Templates and output schemas', where: '.agents/skills/find-home/prompts/contact/ (in git, no personal data)', who: 'whoever improves the prompts' },
  { what: 'The controls you last used in a conversation', where: 'this browser (localStorage fh.chat.controls.<id>)', who: 'the Controls panel' },
];

/** "How the chat works": the functions, a turn step by step, where everything is stored, what it costs, how to edit
 *  your details. The text follows guide/architecture/chat.md. */
@Component({
  selector: 'fh-help-chat',
  imports: [RouterLink],
  template: `
  <div class="fh-page-head">
    <a class="btn btn-sm btn-outline-secondary" routerLink="/chat">← Chat</a>
    <h1>How the chat works</h1>
  </div>
  <div class="fh-help">
    <p class="lead">The Chat helps you write to a landlord about <b>one listing</b>. It runs only when you ask, and it never
      sends anything: you copy the message, send it on the site, then press <b>Mark as sent</b>.</p>

    <h2>1 · What it does</h2>
    <ul>
      <li><b>Simple message</b>: a short first message: who you are, that you are interested, and that you would
        gladly come and see it if the landlord is interested in you. It asks nothing: landlords pass over a first
        message full of questions. Nothing is written when you open the chat: set the options in Controls, then press
        the function.</li>
      <li><b>Find what to ask</b>, on request: a checklist from everything the app knows about the listing. Each alert is missing
        information, something ambiguous, a contradiction (the rent in the text against the rent field), a red flag (no pets,
        a preference for companies, a very short let), or one of your usual questions the ad already answers, with the quote.
        Questions start ticked; red flags and answered ones do not. They are saved with the conversation.</li>
      <li><b>Questions</b>: a short follow-up that asks only the ticked alerts and your usual questions, without presenting
        you again. Paste the landlord's reply in the chat box first and the message answers it.</li>
      <li><b>Full message</b>: one first message with your presentation and the questions together.</li>
      <li><b>Pets</b> (Controls): left out by default, so the message never mentions your pets and the pet questions are
        not asked; pick "mentioned", or ask in the chat box, when you are ready to raise them. The pet question is also left out
        when the listing already says pets are allowed.</li>
      <li><b>The chat box</b>: type a change ("shorter", "more formal", "don't ask about parking"); each change is a new
        version, and ◂ ▸ shows what it changed.</li>
    </ul>

    <h2>2 · A turn, step by step</h2>
    <div class="fh-hflow">
      @for (s of steps; track s.t; let last = $last) {
        <div class="fh-hbox"><div class="fh-hbox-head"><span class="fh-hbox-n">{{ $index + 1 }}</span>{{ s.t }}</div><div>{{ s.d }}</div></div>
        @if (!last) { <span class="fh-harrow" aria-hidden="true">→</span> }
      }
    </div>
    <p>The first turn of a conversation creates a Claude session and sends the listing and your details (a <b>FULL</b>
      prompt). Every later turn <b>resumes</b> that session and sends only the change (a <b>DELTA</b> prompt), unless the
      listing or your details changed since. <b>Open prompt</b> shows the exact text of any turn. New chat starts a new
      session from scratch.</p>

    <h2>3 · Where things are stored</h2>
    <table class="table table-sm small fh-htable">
      <thead><tr><th>What</th><th>Where</th><th>Written by</th></tr></thead>
      <tbody>@for (r of stored; track r.what) { <tr><td>{{ r.what }}</td><td><code>{{ r.where }}</code></td><td>{{ r.who }}</td></tr> }</tbody>
    </table>

    <h2>4 · What it costs</h2>
    <ul>
      <li>Each turn is one run of Claude Code (<code>claude -p</code>) with no tools, on your Claude login. Its cost is what
        the run reports; the conversation adds them up. There is no cost cap.</li>
      <li>Later turns read the earlier ones from the <b>prompt cache</b>, which lasts about an hour, so a change costs a
        fraction of the first turn.</li>
      <li>Changing the <b>model</b> in a conversation loses the cache for that turn: the new model reads the conversation
        again at full price once (the turn says "cache lost").</li>
      <li>Every turn is on the <a routerLink="/runs" [queryParams]="{ kind: 'chat' }">Runs</a> page under the <b>chat</b> filter
        (hidden from the default list).</li>
    </ul>

    <h2>5 · Editing your details</h2>
    <ul>
      <li>The right panel shows each section of <code>config/contact.yaml</code> the prompt uses. <b>✎ Edit</b>, then
        <b>Save to contact.yaml</b>, writes it into the file (comments kept, checked first) for every listing. An edit
        that would make the file invalid is refused.</li>
      <li>A change for one listing only (leave out a topic, add a detail) is asked in the chat box: it shapes that
        conversation's message, not the file.</li>
      <li>The whole file is also on <a routerLink="/settings">Settings</a>. The listing's own facts are read-only here: change
        them on the listing page.</li>
      <li>Unknown facts (a cat's age) become <span class="fh-cph">[placeholders]</span> in the message: add them to your
        details so the next version has them.</li>
    </ul>
  </div>`,
  styles: [`
    .fh-help { max-width: 1100px; }
    .fh-help h2 { font-size: 1.05rem; margin: 22px 0 10px; color: var(--fh-violet); }
    .fh-hflow { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; row-gap: 12px; margin-bottom: 10px; }
    .fh-hbox { --c: #c43dff; width: 190px; align-self: stretch; padding: 10px 12px; border-radius: 14px; border: 1.5px solid var(--c); background: var(--fh-panel);
      box-shadow: 0 0 0 3px color-mix(in srgb, var(--c) 14%, transparent); font-size: 0.78rem; display: flex; flex-direction: column; gap: 4px; }
    .fh-hbox-head { display: flex; align-items: center; gap: 6px; font-weight: 700; font-size: 0.88rem; }
    .fh-hbox-n { width: 20px; height: 20px; border-radius: 50%; background: var(--c); color: #fff; font-size: 0.72rem; display: inline-flex; align-items: center; justify-content: center; }
    .fh-harrow { color: var(--fh-muted); font-weight: 700; }
    .fh-htable code { white-space: normal; }
  `],
})
export class HelpChatPage {
  protected stored = STORED;
  protected steps = [
    { t: 'You ask', d: 'a function, or a change in the chat box, with the controls of the right panel' },
    { t: 'The app builds the prompt', d: 'the listing (facts, full text, pets, ad status, issues), your details from contact.yaml, the template' },
    { t: 'Claude runs', d: 'claude -p, no tools; turn 1 creates the session, later turns resume it' },
    { t: 'The app stores it', d: 'alerts or a new message version, the cost; the page shows it' },
  ];
}
