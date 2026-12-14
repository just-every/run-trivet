export const homeStyles = `
* { box-sizing: border-box; }
body { margin: 0; background: #fdf8f2; color: #171717; font: 400 20px/1.5 Outfit; --rule: #d9d4ce; }
a { display: inline-flex; min-height: 44px; align-items: center; justify-content: center; color: inherit; text-decoration: none; padding: 0 8px; white-space: nowrap; }
a:hover { text-decoration: underline; text-underline-offset: 4px; }
a:focus-visible { outline: 3px solid #702915; outline-offset: 3px; }
p { color: #444; margin: 18px 0 0; text-wrap: pretty; }
h1, h2 { letter-spacing: -.02em; font-weight: 650; margin: 0; line-height: 1.08; text-wrap: balance; }
.rail { width: min(89.3%,1280px); margin-inline: auto; }

header { border-bottom: 1px solid #dfdad4; }
header .rail { min-height: 80px; display: flex; align-items: center; justify-content: space-between; }
.brand { font-size: 36px; font-weight: 750; letter-spacing: -1.5px; gap: 8px; margin-left: -8px; }
nav { display: flex; align-items: center; gap: 24px; font-size: 18px; font-weight: 550; }
.button { color: #fff; background: radial-gradient(ellipse at center,#30302e,#171717); border: 1px solid #111; border-radius: 50px; padding: 9px 26px; font-weight: 550; }
.button:hover { background: #381e18; text-decoration: none; }
.phone, .label { display: none; }

.hero { padding-top: 64px; }
.hero h1 { font-size: clamp(48px,5.3vw,76px); font-weight: 690; line-height: 1.05; }
.hero p { font-size: 22px; line-height: 1.45; margin: 18px 0 40px; }
@media (min-width:641px) { .hero p .wide { display: block; } }
figure { margin: 0; }
.example { border: 2px solid #381e18; border-radius: 14px; padding: 0 38px; background: #fffbf7; }
.campaign-table { width: 100%; border-collapse: collapse; text-align: right; font-size: 16px; }
caption, thead th { text-align: inherit; color: #484441; font-weight: 500; border-bottom: 1px solid var(--rule); height: 54px; }
caption { text-align: left; padding: 15px 0; }
th:first-child { text-align: left; }
@media (min-width:901px) { thead th:nth-child(3), thead th:nth-child(4) { width: 19%; } }
thead th:last-child, td:last-child { padding-right: 30px; }
tbody th { font-size: clamp(20px,2.3vw,28px); font-weight: 600; letter-spacing: -.025em; }
td { height: 104px; font-size: 40px; font-weight: 700; font-variant-numeric: tabular-nums; }
.won { position: relative; color: #381e18; isolation: isolate; }
.won:before { content: ""; position: absolute; inset: 50% auto auto 50%; transform: translate(-50%,-50%); width: 64px; aspect-ratio: 1; border-radius: 50%; background: #ffd0af; z-index: -1; }
.rays { position: absolute; left: calc(50% + 15px); bottom: calc(50% + 12px); width: 36px; color: #d6502c; }
.art { margin: 26px 0 0; background: linear-gradient(164deg,transparent 50%,rgb(255 147 80 / 9%) 50.15%,transparent 90%); }
.linked { display: block; width: min(810px,94%); margin: auto; }
figcaption { padding: 10px 0 56px; font-size: 17px; color: #57504a; text-wrap: balance; }

.reading section { padding: 60px 0; border-top: 1px solid var(--rule); }
.reading p { max-width: 65ch; }
.reading p strong { white-space: nowrap; }
h2 { font-size: clamp(32px,3.1vw,44px); }
.draft { background: #fffbf7; border: 1.5px solid #381e18; border-radius: 14px; font-size: 18px; line-height: 1.6; padding: 20px 28px 22px; max-width: 65ch; margin: 28px 0 18px; }
.date { border-bottom: 1px solid var(--rule); padding-bottom: 12px; margin-bottom: 16px; font-weight: 500; }
.decision { margin: 6px 0; }
.decision strong { font-size: 1.35em; white-space: nowrap; letter-spacing: -.02em; }
.cta { text-align: center; margin-top: 42px; }
.cta a { padding: 13px 38px; }
footer { border-top: 1px solid var(--rule); display: flex; justify-content: flex-end; padding: 24px max(5.35%,(100vw - 1280px)/2); }

@media (max-width:900px) {
  .example { padding: 0 18px; }
  header nav { gap: 8px; font-size: 16px; }
  thead th, td { padding-left: 8px; }
  thead th:first-child { padding-left: 0; }
  .hero { padding-top: 44px; }
}

@media (max-width:640px) {
  body { font-size: 17px; }
  .rail { width: calc(100% - 40px); }
  header .rail { min-height: 74px; gap: 4px; }
  .brand { gap: 4px; font-size: 22px; letter-spacing: -.6px; }
  .brand img { width: 28px; height: 28px; }
  nav, header nav { font-size: 15px; gap: 6px; }
  .button { padding: 8px 14px; }
  .wide { display: none; }
  .phone { display: inline; }
  .hero { padding-top: 38px; }
  .hero h1 { font-size: 40px; line-height: 1.08; }
  h1 span, .result { display: block; }
  .hero p { font-size: 18px; max-width: 16em; margin: 16px 0 28px; }
  .example { padding: 0 18px 12px; }
  .campaign-table, caption, tbody, tr, th { display: block; }
  caption { font-size: 14px; height: auto; padding: 13px 0; }
  thead { position: absolute; clip-path: inset(50%); width: 1px; height: 1px; overflow: hidden; }
  tbody th { font-size: 24px; padding: 12px 0; }
  td, td:last-child { display: flex; align-items: center; justify-content: space-between; padding: 0 15px 0 0; gap: 6px; min-height: 48px; height: auto; font-size: 28px; border-top: 1px solid var(--rule); }
  .label { display: block; font-size: 15px; font-weight: 450; text-align: left; }
  .won:before { width: 41px; }
  .rays { width: 21px; left: calc(50% + 10px); bottom: calc(50% + 7px); }
  .art { margin-top: 32px; padding-bottom: 24px; }
  .linked { width: min(93%,380px); }
  figcaption { padding: 28px 0 40px; font-size: 16px; }
  h2 { font-size: 30px; line-height: 1.15; }
  .reading section { padding: 40px 0; }
  .reading p { margin-top: 14px; }
  .draft { font-size: 16px; padding: 16px; margin: 22px 0 16px; }
  .draft span:not(.wide) { white-space: nowrap; }
  .decision strong { font-size: 20px; }
  .cta { margin-top: 28px; }
  footer { padding: 14px 20px; }
}

@media (max-width:379px) {
  header nav { gap: 1px; }
  header .button { padding-inline: 8px; }
}

@media (max-width:359px) {
  header .rail { flex-wrap: wrap; padding-block: 10px; }
  header nav { display: contents; }
  header .button { width: 100%; }
  .hero h1 { font-size: 36px; }
}
`
