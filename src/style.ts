export const CSS = `:root{color-scheme:light dark;--bg:#eceef1;--card:#fff;--ink:#16181d;--soft:#565c67;--line:#d3d7dd;--blue:#1d4fb4;--on-blue:#fff;--red:#b3261e;--green:#1c6b41;--steel:#aab0ba;--white-plate:#fff}
@media (prefers-color-scheme:dark){:root{--bg:#121417;--card:#1c1f24;--ink:#eef0f3;--soft:#a6adb9;--line:#343942;--blue:#8fb4ff;--on-blue:#0d1a33;--red:#ff9a91;--green:#7fd3a3;--steel:#6d747f;--white-plate:#e9ebee}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:17px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
header,main,footer{max-width:60rem;margin:0 auto;padding:0 1.25rem}
header{padding-top:1.25rem}
.brand{display:inline-flex;align-items:center;gap:.6rem;color:inherit;text-decoration:none;font-weight:700}
.brand img{display:block}
main{padding-top:2.5rem;padding-bottom:3rem}
h1{font-size:clamp(2.1rem,7vw,3.6rem);line-height:1.04;letter-spacing:-.035em;font-weight:800;margin:0 0 1rem;max-width:15ch;text-wrap:balance}
h1.small{font-size:clamp(1.7rem,5vw,2.2rem);letter-spacing:-.025em;max-width:none}
h2{font-size:1.1rem;line-height:1.3;margin:0 0 .35rem}
p{margin:0 0 1rem}
a{color:var(--blue)}
.lead{font-size:1.15rem;max-width:36rem;color:var(--soft)}
.button,button{display:inline-block;font:inherit;font-weight:650;border:0;border-radius:.6rem;padding:.75rem 1.2rem;background:var(--blue);color:var(--on-blue);text-decoration:none;cursor:pointer}
button.quiet{background:none;color:var(--ink);box-shadow:inset 0 0 0 1.5px var(--steel)}
button.danger{background:var(--red);color:var(--card)}
:focus-visible{outline:3px solid var(--blue);outline-offset:3px;border-radius:.3rem}
.soon{font-weight:650}
.notice{background:var(--card);border-radius:.6rem;padding:.8rem 1rem;box-shadow:inset 0 0 0 1.5px var(--blue)}
.example{display:grid;gap:1rem;margin:2.5rem 0}
.plan,.routine{border-radius:.9rem;padding:1.25rem;min-width:0}
.plan{border:1.5px dashed var(--steel)}
.routine{background:var(--card)}
.where{font-size:.9rem;color:var(--soft);margin:0 0 .75rem}
pre{margin:0;font:.92rem/1.7 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;white-space:pre-wrap}
.session{font-weight:700;font-size:1.15rem;margin:0 0 .25rem}
.session span{font-weight:400;color:var(--soft);font-size:1rem}
.routine ul{list-style:none;margin:0;padding:0}
.routine li{display:grid;grid-template-columns:3.4rem 1fr;column-gap:.9rem;padding:.7rem 0;border-top:1px solid var(--line)}
.routine li>span:last-child{grid-column:2;color:var(--soft);font-variant-numeric:tabular-nums}
.bar{grid-row:span 2;align-self:center;display:flex;align-items:center;gap:2px;height:2.6rem;background:linear-gradient(var(--steel),var(--steel)) center/100% 4px no-repeat;padding-left:.7rem}
.bar i{display:block;border-radius:3px}
.p25{width:11px;height:100%;background:#d23b30}
.p15{width:9px;height:82%;background:#efc12f}
.p5{width:7px;height:46%;background:var(--white-plate);box-shadow:inset 0 0 0 1.5px var(--soft)}
.bar.none{background:none}
.points{display:grid;gap:1.5rem}
.points p,.connections p{margin-bottom:.75rem;color:var(--soft)}
.connections{display:grid;gap:1rem;margin:0 0 1.5rem}
.connections>div{background:var(--card);border-radius:.9rem;padding:1.25rem 1.25rem .75rem}
.on,.off{font-weight:500;font-size:.95rem;margin-left:.4rem}
.on{color:var(--green)}
.off{color:var(--soft)}
.leave{display:grid;gap:1rem;justify-items:start}
summary{cursor:pointer;padding:.4rem 0}
article{max-width:44rem}
article h2{margin-top:2rem}
article ul{padding-left:1.2rem;margin:0 0 1rem}
article li{margin-bottom:.4rem}
table{border-collapse:collapse;width:100%;font-size:.95rem;margin-bottom:1.25rem}
th,td{text-align:left;vertical-align:top;padding:.6rem .75rem .6rem 0;border-bottom:1px solid var(--line)}
footer{border-top:1px solid var(--line);padding-top:1.25rem;padding-bottom:2rem;color:var(--soft);font-size:.92rem}
footer a{margin-right:1rem}
@media (max-width:45.99rem){thead{position:absolute;clip-path:inset(50%)}tr,td{display:block}tr{padding:.75rem 0;border-bottom:1px solid var(--line)}td{border:0;padding:0}td:first-child{font-weight:650}td:nth-child(2){color:var(--soft)}td:nth-child(2)::before{content:"From "}}
@media (min-width:46rem){main{padding-top:4rem}.example{grid-template-columns:1fr 1.15fr;margin:3.5rem 0}.points{grid-template-columns:repeat(3,1fr);gap:2rem}.connections{grid-template-columns:1fr 1fr}}
`;
