import { Component } from '@angular/core';

/** The four-colour Google Maps pin, for the buttons that open a place there (googleMapsUrl). */
@Component({
  selector: 'fh-google-maps-icon',
  template: `
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <defs><clipPath id="fh-gm-pin"><path d="M12 1.5a7.8 7.8 0 0 0-7.8 7.8c0 2.4 1 4.2 2.6 6.2 2 2.5 3.4 4 4.2 6.4.2.7.5 1.1 1 1.1s.8-.4 1-1.1c.8-2.4 2.2-3.9 4.2-6.4 1.6-2 2.6-3.8 2.6-6.2A7.8 7.8 0 0 0 12 1.5z" /></clipPath></defs>
    <g clip-path="url(#fh-gm-pin)">
      <path fill="#34a853" d="M0 0h24v24H0z" /><path fill="#fbbc04" d="M0 9 12 9.3 5 19 0 16z" /><path fill="#ea4335" d="M0 0h9l3 9.3L4 14 0 11z" />
      <path fill="#1a73e8" d="M8 0h8l-4 9.3L6 4z" /><path fill="#4285f4" d="M14 0h10v9l-12 .3z" />
    </g>
    <circle cx="12" cy="9.3" r="2.9" fill="#fff" />
  </svg>`,
  styles: [`:host { display: inline-flex; } svg { width: 1.35em; height: 1.35em; }`],
})
export class GoogleMapsIcon {}
