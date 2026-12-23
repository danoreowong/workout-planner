// Plates own the colour. Everything else is ink on concrete, or chalk on gym rubber in dark mode.
export const styles = (fontPath: string) => `@font-face{font-family:"Familjen Grotesk";src:url("${fontPath}") format("woff2");font-weight:400 700;font-display:swap}
:root{color-scheme:light dark;--ground:#dfe2e2;--ink:#1c1e1f;--soft:#4b5052;--line:#b4babb;--steel:#858c98;--danger:#a3241b;--gutter:1.25rem}
@media (prefers-color-scheme:dark){:root{--ground:#2b2e30;--ink:#f3f3f0;--soft:#c0c5c6;--line:#54595c;--steel:#959ca7;--danger:#ffa79f}}
*{box-sizing:border-box}
body{margin:0;background:var(--ground);color:var(--ink);font:1.125rem/1.5 "Familjen Grotesk",system-ui,sans-serif}
header,main,footer{max-width:66rem;margin-inline:auto;padding-inline:var(--gutter)}
header{padding-top:1.25rem;display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:1rem}
.brand{display:inline-flex;align-items:center;gap:.65rem;color:inherit;text-decoration:none;font-weight:600}
.brand img{display:block}
.brand span{font-weight:400;color:var(--soft)}
main{padding-block:3rem 4rem}
h1{font-size:clamp(2rem,5.2vw,3.25rem);line-height:1.08;letter-spacing:-.015em;font-weight:600;margin:0 0 1.25rem;max-width:22ch;text-wrap:balance}
h2{font-size:1.125rem;line-height:1.5;font-weight:600;margin:0}
p{margin:0 0 1rem;max-width:62ch}
ul,ol{margin:0 0 1rem;padding-left:1.25rem;max-width:62ch}
li{margin-bottom:.5rem}
a{color:inherit;text-underline-offset:.18em;text-decoration-thickness:1px}
a:hover{text-decoration-thickness:2px}
strong,b{font-weight:600}
.lead{font-size:1.3125rem;line-height:1.42;max-width:44ch}
.steps{max-width:46ch}
.button,button{display:inline-block;font:inherit;font-weight:600;border:2px solid var(--ink);border-radius:4px;padding:.6rem 1.1rem;background:var(--ink);color:var(--ground);text-decoration:none;cursor:pointer}
button.quiet,.button.quiet{background:none;color:var(--ink)}
button.danger{background:none;border-color:var(--danger);color:var(--danger)}
:focus-visible{outline:3px solid var(--ink);outline-offset:3px}
.example{display:grid;grid-template-columns:1fr auto;margin:3rem 0 3.5rem}
.ends,.example ul,.example li{display:contents}
.ends p,.typed{grid-column:1/-1;order:1}
.ends p{margin:0 0 .6rem;font-weight:600}
.ends p+p{order:2;margin:2rem 0 .6rem}
.typed{padding:.2rem .9rem;border:solid var(--steel);border-width:0 2px}
.typed::before{content:"- "}
li:first-child>.typed{padding-top:.7rem;border-top-width:2px;border-radius:4px 4px 0 0}
li:last-child>.typed{padding-bottom:.7rem;border-bottom-width:2px;border-radius:0 0 4px 4px}
.routine,.bar{order:3;padding-block:.8rem;border-top:1px solid var(--line)}
.routine b{display:block;font-size:1.25rem;line-height:1.3}
.bar{display:flex;align-items:center;padding-left:1rem}
.bar i{flex:none;display:block}
.bar .shaft{display:none}
.bar .collar{width:4px;height:12px;background:var(--steel);border-radius:1.5px}
.bar .sleeve{width:1rem;height:6px;background:var(--steel);border-radius:0 2px 2px 0}
.plate{height:2.75rem;border-radius:3px}
.kg25{width:14px;background:#d23b30}
.kg20{width:12px;background:#2f6fe0}
.kg15{width:10px;background:#efc12f}
.kg10{width:8px;background:#2fa35c}
.copy{margin:0;border:2px solid var(--steel);border-radius:4px;padding:1rem;font:inherit;font-size:1rem;white-space:pre-wrap;overflow-wrap:anywhere;max-width:62ch;-webkit-user-select:all;user-select:all;cursor:copy}
.split{border-top:1px solid var(--line);padding:1.25rem 0 1.5rem}
.split h2{margin-bottom:.5rem}
.split>:last-child>:last-child,.split>:last-child{margin-bottom:0}
h3{font-size:1.3125rem;line-height:1.3;font-weight:600;margin:0 0 .15rem}
fieldset{border:0;padding:0;margin:0 0 1.75rem;max-width:30rem;min-width:0}
legend{padding:0;font-weight:600;font-size:1.25rem}
legend span{font-weight:400;font-size:1rem;color:var(--soft)}
label{display:block;margin:.25rem 0 .2rem;color:var(--soft);font-size:1rem}
select,input,textarea{font:inherit;width:100%;padding:.55rem .6rem;border:2px solid var(--steel);border-radius:4px;background:var(--ground);color:var(--ink)}
fieldset details{margin-top:.25rem}
textarea{display:block;margin-bottom:1rem;resize:vertical;max-width:40rem}
.matched{border-top:1px solid var(--line);margin-bottom:1.5rem;max-width:30rem}
.matched>details{margin:0;border-bottom:1px solid var(--line)}
.matched fieldset{margin:.25rem 0 1rem}
.split>details{margin-top:0}
.split>details>summary{padding-top:0}
.row{display:flex;flex-wrap:wrap;gap:.75rem}
h3+ul{margin-top:.75rem}
form+p{margin-top:1rem}
[hidden]{display:none!important}
.rows{list-style:none;padding:0;border-top:1px solid var(--line)}
.rows>li{margin:0;border-bottom:1px solid var(--line)}
.rows legend{padding-top:.9rem}
.rows fieldset{padding:0 0 .9rem;margin:0}
.rows>li>p,.rows>.lift-what{padding:.9rem 0;margin:0}
[id^=line-],#add,#result{scroll-margin-top:1rem}
.soft{color:var(--soft)}
.lift>summary,.lift-what{display:grid;grid-template-columns:1fr auto;column-gap:1rem;align-items:baseline;list-style:none;max-width:none}
.lift>summary{padding:.9rem .5rem;margin-inline:-.5rem;border-radius:4px}
.lift>summary::-webkit-details-marker{display:none}
.lift-what>*,.lift>summary>*{grid-column:1/-1}
.lift>summary>b{grid-column:1}
.toggle{grid-area:1/2!important;text-decoration:underline;text-underline-offset:.2em}
.lift[open]>summary .toggle>:first-child,.lift:not([open])>summary .toggle>:last-child{display:none}
.work>:first-child{min-width:min(7.5rem,100%)}
.work{display:flex;flex-wrap:wrap;column-gap:1rem;font-size:1.375rem;line-height:1.35;font-variant-numeric:tabular-nums}
.work small{font-size:1rem;color:var(--soft)}
.lift .soft,.lift-what .soft{font-size:1rem;line-height:1.45}
.lift.add>summary{display:block;text-decoration:underline;text-underline-offset:.2em}
.lift{scroll-margin-block:1rem 6rem}
.lift .soft::first-letter,.lift-what .soft::first-letter{text-transform:uppercase}
.panel{display:grid;gap:.75rem;padding:.25rem 0 1.25rem}
.panel>*,.panel .wrong{margin:0}
.panel details{margin:0}
.panel details>div{margin-top:.5rem}
fieldset>.panel{padding-bottom:.35rem}
.boxes{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:.75rem}
.wrong{color:var(--danger);font-weight:600}
[role=listbox]{list-style:none;margin:.25rem 0 0;padding:0;border:2px solid var(--steel);border-radius:4px}
[role=option]{margin:0;padding:.65rem .6rem;cursor:pointer}
[role=option]+[role=option]{border-top:1px solid var(--line)}
[role=option][aria-selected=true],[role=option]:hover{background:var(--ink);color:var(--ground)}
.stick{position:sticky;bottom:0;margin:0;padding:.75rem 0;background:var(--ground);border-top:1px solid var(--line)}
[aria-busy=true] button{opacity:.6}
input[aria-invalid]{border-color:var(--danger)}
@media (hover:hover){.lift>summary:hover{background:color-mix(in srgb,var(--ink) 6%,transparent)}}
.lift>summary:active{background:color-mix(in srgb,var(--ink) 12%,transparent)}
button:active,.button:active{opacity:.75}
#notices{position:fixed;z-index:1;inset:calc(.75rem + env(safe-area-inset-top)) var(--gutter) auto;display:flex;justify-content:center;pointer-events:none}
.notice{flex:1;display:flex;align-items:flex-start;justify-content:space-between;max-width:34rem;background:var(--ink);color:var(--ground);border-radius:4px;box-shadow:0 .25rem 1rem rgb(0 0 0/.35);pointer-events:auto}
.notice p{margin:0;padding:.7rem 0 .7rem 1rem}
.notice button{flex:none;width:3rem;height:3rem;padding:0;border:0;background:none;color:inherit;font-size:1.625rem;font-weight:400;line-height:1}
.notice :focus-visible{outline-color:var(--ground);outline-offset:-5px}
@media (prefers-reduced-motion:no-preference){.notice{transition:opacity .15s,translate .15s}@starting-style{.notice{opacity:0;translate:0 -.5rem}}}
@media (scripting:none){#notices{position:static;padding:1rem var(--gutter) 0}.notice button{display:none}.notice p{padding-right:1rem}}
.hint{color:var(--soft);font-size:.9375rem;margin:.25rem 0 1rem}
.panel .hint{margin:-.35rem 0 0}
button.link{background:none;border:0;padding:.25rem 0;min-height:2.75rem;color:inherit;font-weight:400;text-decoration:underline;text-underline-offset:.2em}
.link.inline{min-height:0;padding:.6rem .25rem;margin:-.6rem -.25rem}
.week{list-style:none;padding:0}
.week span{color:var(--soft)}
.week li>span:first-child{display:inline-block;width:6.5rem}
.week b+span{margin-left:.5rem}
.saved{list-style:none;padding:0}
.saved li{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:1rem}
.saved button{padding:.25rem .7rem}
summary{cursor:pointer;padding:.65rem 0;-webkit-tap-highlight-color:transparent}
details{margin-top:.75rem}
table{border-collapse:collapse;width:100%;margin-bottom:1.5rem;font-size:1.0625rem;line-height:1.4}
th,td{text-align:left;vertical-align:top;padding:.65rem 1rem .65rem 0;border-bottom:1px solid var(--line)}
th{font-weight:600;padding-top:0}
th:first-child{width:42%}
td:last-child::first-letter{text-transform:uppercase}
footer{padding-bottom:2.5rem;color:var(--soft);font-size:1rem}
header>a:last-child:not(.brand){padding:.65rem 0}
footer a{display:inline-block;padding:.4rem 0;margin-right:1.25rem;white-space:nowrap}
footer p{margin-bottom:.4rem}
@media (max-width:47.99rem){thead{position:absolute;clip-path:inset(50%)}tr,td{display:block}tr{padding:.75rem 0;border-bottom:1px solid var(--line)}td{border:0;padding:0}td:first-child{font-weight:600}td:last-child{color:var(--soft)}td:last-child::before{content:"Kept "}tr:first-child{padding-top:0}}
@media (max-width:47.99rem){.stick button{flex:1}}
@media (min-width:48rem){
main{padding-block:4.5rem 5rem}
.split{display:grid;grid-template-columns:14rem 1fr;column-gap:2rem}
.split h2{margin:0}
.session h2{line-height:1.7rem}
.example{display:block;margin:3.5rem 0 4rem}
.example ul{display:block;margin:0;padding:0;max-width:none}
.ends,.example li{display:grid;grid-template-columns:minmax(0,1.6fr) minmax(0,1fr);column-gap:1.5rem}
.ends p,.ends p+p{grid-column:auto;margin:0 0 .5rem;color:var(--soft);font-weight:400}
.example li{align-items:center;margin-bottom:1.5rem;grid-template-rows:7rem}
.example li>.typed,.bar{grid-area:1/1}
.example li>.typed{align-self:center;transform:translateY(-1.35rem);padding:0;border:0;font-size:1.25rem;text-wrap:balance}
.routine{grid-area:1/2;padding:0;border:0}
.bar{height:7rem;margin:0;padding:0;border:0}
.bar .shaft{display:block;flex:1;height:7px;background:var(--steel);border-radius:4px 0 0 4px}
.bar .collar{width:9px;height:26px;border-radius:3px}
.bar .sleeve{width:4.5rem;height:14px;border-radius:0 4px 4px 0}
.plate{height:100%;border-radius:7px}
.kg25{width:28px}.kg20{width:25px}.kg15{width:21px}.kg10{width:17px}
}
`;
