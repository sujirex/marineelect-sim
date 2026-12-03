/** Static explanatory drawings shared between pages. */
export const axesFigure = `<svg viewBox="0 0 560 300" class="flow" role="img" aria-label="MMG axes and forces: ship plan view with x forward and y to starboard, heading psi from north, drift angle beta, yaw rate r, rudder angle delta, hull forces XH YH NH, propeller thrust XP and rudder normal force FN">
  <defs><marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" class="ah" /></marker></defs>
  <line x1="60" y1="280" x2="60" y2="30" class="ar" /><text x="66" y="38" class="sm">North (x₀)</text><line x1="60" y1="280" x2="520" y2="280" class="ar" /><text x="470" y="272" class="sm">East (y₀)</text>
  <g transform="translate(290,160) rotate(25)">
    <path d="M150,0 L110,-30 L-140,-30 L-150,-20 L-150,20 L-140,30 L110,30 Z" class="bx" />
    <line x1="-160" y1="0" x2="200" y2="0" class="ar" /><text x="204" y="4" class="sm">x</text>
    <line x1="0" y1="-60" x2="0" y2="70" class="ar" /><text x="4" y="80" class="sm">y (starboard)</text>
    <rect x="-162" y="-3" width="10" height="6" class="bx k" /><text x="-182" y="-10" class="sm">propeller</text>
    <g transform="translate(-170,0) rotate(-20)"><rect x="-14" y="-2" width="16" height="4" class="bx k" /></g><text x="-210" y="26" class="sm">rudder δ</text>
    <line x1="-170" y1="0" x2="-170" y2="45" class="ar" /><text x="-166" y="58" class="sm">F_N</text>
    <line x1="-150" y1="12" x2="-80" y2="12" class="ar" /><text x="-130" y="26" class="sm">X_P</text>
    <line x1="20" y1="0" x2="20" y2="-40" class="ar" /><text x="24" y="-44" class="sm">Y_H</text>
    <line x1="0" y1="0" x2="70" y2="18" class="ar" /><text x="74" y="22" class="sm">U, drift β</text>
    <path d="M40,-55 A60,60 0 0 1 80,-30" class="ar" /><text x="84" y="-44" class="sm">r, N</text>
  </g>
  <path d="M60,120 A70,70 0 0 1 100,80" class="ar" style="marker-end:none" /><text x="96" y="110" class="sm">ψ</text>
</svg>`;
