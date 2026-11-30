import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { PipelineRun, Site, SitePipeline } from '../models';
import { ApiService } from '../services/api.service';
import { SiteCard } from './site-card';
import { SitePipelinePage, toOwn, toYaml } from './site-pipeline';

const DEFAULTS = {
  scan: { on: true, model: 'sonnet' }, details: { on: true, model: 'sonnet', n: 40, refresh_days: 15 },
  pets: { on: true, model: 'haiku', n: 50 }, status: { on: true, model: 'sonnet', n: 30 }, analysis: { on: true },
  routes: { on: true, min_score: 0.7 }, score: { on: true },
};
const PIPE: SitePipeline = {
  site: 'fiktiv', name: 'Fiktiv Hyra', order: ['scan', 'details', 'pets', 'status', 'analysis', 'routes', 'score'],
  steps: { ...DEFAULTS, scan: { on: true, model: 'sonnet', method: 'browser', pages: 10 },
    details: { ...DEFAULTS.details, method: 'agent' }, status: { ...DEFAULTS.status, method: 'agent' } } as SitePipeline['steps'],
  own: {}, defaults: DEFAULTS as SitePipeline['defaults'], methods: { scan: ['browser'], details: ['agent'], status: ['agent'] },
  costs: {} as SitePipeline['costs'], pages_max: 20,
  last: { id: 'p1', site_slug: 'fiktiv', status: 'running', started_at: new Date().toISOString(),
    steps: { scan: { state: 'done', counts: { new: 3 } }, details: { state: 'running', started_at: new Date().toISOString() } } },
};

function setup() {
  const api = {
    sitePipeline: vi.fn(() => of(structuredClone(PIPE))),
    saveSitePipeline: vi.fn(() => of({ steps: PIPE.steps, own: {} })),
    pipelineRun: vi.fn(() => of(PIPE.last)),
    updateSite: vi.fn(), cancelPipeline: vi.fn(() => of({ status: 'cancelling' })), sites: vi.fn(() => of({ items: [] })),
  };
  TestBed.configureTestingModule({ imports: [SitePipelinePage], providers: [provideRouter([]), { provide: ApiService, useValue: api }] });
  return api;
}

describe('site pipeline page', () => {
  it('draws the seven steps in order, with the running one and its counts', () => {
    setup();
    const f = TestBed.createComponent(SitePipelinePage);
    f.componentRef.setInput('slug', 'fiktiv');
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    const boxes = [...el.querySelectorAll('.fh-pbox')];
    expect(boxes.map((b) => b.querySelector('header b')?.textContent)).toEqual(['Scan', 'Details', 'Pets', 'Status', 'Analysis', 'Routes', 'Score']);
    expect(el.querySelectorAll('.fh-parrow').length).toBe(6);
    expect(boxes[1].className).toContain('st-running');
    expect(boxes[0].textContent).toContain('3 new');
    expect(el.textContent).toContain('Cancel update');
  });

  it('turns a step off and saves only what differs from the defaults', () => {
    const api = setup();
    const f = TestBed.createComponent(SitePipelinePage);
    f.componentRef.setInput('slug', 'fiktiv');
    f.detectChanges();
    const page = f.componentInstance as any;
    expect(page.dirty()).toBe(false);
    page.set('pets', 'on', false);
    page.set('routes', 'min_score', 0.8);
    f.detectChanges();
    expect((f.nativeElement as HTMLElement).querySelectorAll('.fh-pbox')[2].className).toContain('off');
    expect(page.dirty()).toBe(true);
    page.save();
    expect(api.saveSitePipeline).toHaveBeenCalledWith('fiktiv', expect.objectContaining({
      pets: { on: false }, routes: { on: true, min_score: 0.8 }, scan: { on: true, method: 'browser', pages: 10 },
      details: { on: true, method: 'agent' }, analysis: { on: true } }));
  });

  it('never writes a step the site does without', () => {
    const steps = { ...PIPE.steps, status: { on: false, na: 'the scan reads the complete feed' } } as any;
    const own = toOwn(steps, PIPE.defaults as any);
    expect('status' in own).toBe(false);
    expect(toYaml(own)).not.toContain('status');
  });

  it('writes the YAML the file gets', () => {
    const own = toOwn(PIPE.steps as any, PIPE.defaults as any);
    expect(toYaml(own).split('\n').slice(0, 3)).toEqual(['pipeline:', '  scan:     {on: true, method: browser, pages: 10}', '  details:  {on: true, method: agent}']);
  });
});

describe('site card', () => {
  const site = (p: Partial<Site>): Site => ({ slug: 'fiktiv', name: 'Fiktiv', url: 'https://x.invalid', kinds: ['rent'], status: 'active',
    role: 'scanned', update: true, scan: { script: { enabled: false, reason: 'no' }, browser: { enabled: true, reason: null, default_pages: 5, max_pages: 10 } }, ...p });

  it('offers Update and Show pipeline, and the running step with Cancel during an update', () => {
    TestBed.configureTestingModule({ imports: [SiteCard], providers: [provideRouter([]), { provide: ApiService, useValue: { sites: () => of({ items: [] }) } }] });
    const f = TestBed.createComponent(SiteCard);
    f.componentRef.setInput('site', site({}));
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect([...el.querySelectorAll('.fh-update-row > *')].map((b) => b.textContent?.trim())).toEqual(['Update', 'Show pipeline']);
    const running: PipelineRun = { id: 'p', site_slug: 'fiktiv', status: 'running', started_at: new Date().toISOString(),
      steps: { scan: { state: 'done' }, details: { state: 'running', started_at: new Date().toISOString() } } };
    f.componentRef.setInput('site', site({ last_pipeline: running }));
    f.detectChanges();
    expect(el.querySelector('.fh-update-row')?.textContent).toContain('Cancel');
    expect(el.querySelector('.fh-slot-last')?.textContent).toContain('Details');
    expect(el.querySelectorAll('.fh-pdot').length).toBe(7);
  });
});
