import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { PIPELINE_STEPS, PipelineRun, PipelineStepKey } from '../models';
import { STATE_LABEL, STEP_INFO, stepCounts } from '../pipeline-format';

/** A pipeline run in miniature: one dot per step in its colour, filled when done, pulsing while it runs, red when it
 *  failed, dashed when off or not run. Hovering a dot tells the step's state and counts. */
@Component({
  selector: 'fh-pipeline-strip',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
  <span class="fh-pstrip" [attr.aria-label]="'Update ' + (run()?.status ?? 'never run')">
    @for (k of steps; track k; let last = $last) {
      @let s = run()?.steps?.[k];
      <span class="fh-pdot" [class]="'fh-pdot st-' + (s?.state ?? 'none')" [style.--c]="info[k].colour"
            [title]="info[k].label + ': ' + (s ? label[s.state] : 'never run') + (counts(k) ? ' · ' + counts(k) : '') + (s?.reason ? ' · ' + s.reason : '') + (s?.note ? ' · ' + s.note : '')"></span>
      @if (!last) { <span class="fh-pline" [class.on]="s?.state === 'done' || s?.state === 'skipped'"></span> }
    }
  </span>`,
  styles: [`
    .fh-pstrip { display: inline-flex; align-items: center; }
    .fh-pdot { width: 11px; height: 11px; border-radius: 50%; border: 2px solid var(--c); background: transparent; flex: none; }
    .fh-pdot.st-done { background: var(--c); box-shadow: 0 0 6px -1px var(--c); }
    .fh-pdot.st-skipped { background: color-mix(in srgb, var(--c) 45%, transparent); }
    .fh-pdot.st-running { background: var(--c); animation: fh-pulse 1.1s ease-in-out infinite; box-shadow: 0 0 9px var(--c); }
    .fh-pdot.st-failed { border-color: var(--fh-bad); background: var(--fh-bad); box-shadow: 0 0 8px var(--fh-bad); }
    .fh-pdot.st-off, .fh-pdot.st-not_run, .fh-pdot.st-none, .fh-pdot.st-cancelled, .fh-pdot.st-waiting { opacity: 0.4; border-style: dashed; }
    .fh-pline { width: 8px; height: 2px; background: var(--fh-muted); opacity: 0.35; }
    .fh-pline.on { opacity: 0.9; }
    @keyframes fh-pulse { 50% { transform: scale(1.3); } }
  `],
})
export class PipelineStrip {
  readonly run = input<PipelineRun | null | undefined>(null);
  protected steps = PIPELINE_STEPS;
  protected info = STEP_INFO;
  protected label = STATE_LABEL;
  protected counts = (k: PipelineStepKey) => stepCounts(this.run()?.steps?.[k]);
}
