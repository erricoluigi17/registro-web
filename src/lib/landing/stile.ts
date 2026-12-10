/**
 * PAGINA DELLE VISITE · IL CSS, scritto a mano e messo dentro la pagina (niente file da scaricare a parte).
 *
 * Senza JavaScript si vede la versione generale: i quattro titoli sono tutti nell'HTML e qui si mostra quello
 * dell'età che lo script di testa scrive su `<html data-per>`; scheda e recensioni della sede del link vengono prima
 * con `order`. Le linguette della giornata e i due avvisi (`#modulo-errore`, `#non-riuscito`) funzionano senza script.
 * Colori del marchio: verde #006A5F, giallo #FDC400, crema #FEF1E4. Un solo font del marchio, il resto di sistema.
 */

const BASE = `
@font-face{font-family:KvBarlow;src:url(/visita/barlow-700.woff2) format("woff2");font-weight:700;font-display:optional}
:root{--v:#006A5F;--vs:#004d45;--g:#FDC400;--c:#FEF1E4;--t:#1f2d2b;--t2:#4d5f5c;--b:#fff;--r:18px}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%;scroll-behavior:smooth}
body{margin:0;background:var(--c);color:var(--t);font:17px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif}
img{max-width:100%;height:auto;display:block}
a{color:var(--v)}
h1,h2,h3,.cifra,.bottone,.scelta span{font-family:KvBarlow,"Arial Narrow",sans-serif;font-weight:700}
h1{font-size:clamp(26px,7vw,40px);line-height:1.1;margin:.4em 0;color:var(--v)}
h2{font-size:clamp(26px,7vw,36px);line-height:1.05;margin:0 0 .6em;color:var(--v);text-transform:uppercase}
h3{font-size:24px;line-height:1.1;margin:0 0 .3em;color:var(--v)}
.dentro{max-width:680px;margin:0 auto;padding:0 16px}
section{padding:36px 0}
.testata{background:var(--v);color:var(--c);padding:10px 0}
.testata .dentro{display:flex;align-items:center;justify-content:space-between;gap:12px}
.logo{display:block;width:112px;height:38px;background:url(/visita/logo.webp) no-repeat 0 50%/contain}
.testata p{margin:0;font-size:13px;line-height:1.2;text-align:right}
@media (min-width:360px){.testata p{white-space:nowrap}}
.bottone{display:block;width:100%;border:0;border-radius:999px;background:var(--g);color:var(--vs);font-size:22px;text-transform:uppercase;text-decoration:none;text-align:center;padding:14px 20px;cursor:pointer;box-shadow:0 3px 0 #c99b00}
.bottone:focus-visible,.scelta input:focus-visible+span{outline:3px solid var(--v);outline-offset:3px}
.bottone[disabled]{opacity:.6}
.secondario{background:var(--b);color:var(--v);box-shadow:inset 0 0 0 2px var(--v)}
.nascosto{position:absolute!important;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.scorre{display:flex;gap:12px;overflow-x:auto;scroll-snap-type:x mandatory;scroll-padding:0 16px;padding:4px 16px 12px;margin:0 -16px;scrollbar-width:none}
.scorre::-webkit-scrollbar{display:none}
.scorre>*{scroll-snap-align:start;flex:0 0 78%;max-width:320px}
figure{margin:0}
figcaption{font-size:13px;color:var(--t2);margin-top:4px}
.carta{background:var(--b);border-radius:var(--r);padding:16px;box-shadow:0 1px 3px rgba(0,0,0,.08)}
`

const PRIMO_SCHERMO = `
.primo{padding:0 0 8px}
.primo .foto{margin:0 -16px;aspect-ratio:2/1;overflow:hidden;background:#dfe9e7}
.primo .foto img{width:100%;height:100%;object-fit:cover;object-position:50% 35%}
[data-titolo]{display:none}
[data-titolo=generale]{display:inline}
html[data-per=nido] [data-titolo=generale],html[data-per=infanzia] [data-titolo=generale],html[data-per=primaria] [data-titolo=generale]{display:none}
html[data-per=nido] [data-titolo=nido],html[data-per=infanzia] [data-titolo=infanzia],html[data-per=primaria] [data-titolo=primaria]{display:inline}
.prove{list-style:none;margin:0 0 10px;padding:0;display:flex;flex-wrap:wrap;gap:6px}
.prove li{background:var(--b);border-radius:999px;padding:3px 10px;font-size:14px;font-weight:600;color:var(--vs)}
.visite{margin:0;font-size:15px;color:var(--t2)}
@media (min-width:700px){.primo .foto{margin:16px 0 0;border-radius:var(--r)}}
`

const MODULO = `
.modulo{padding:16px 0 28px}
form{background:var(--b);border-radius:var(--r);padding:18px 16px;box-shadow:0 2px 10px rgba(0,77,69,.12)}
fieldset{border:0;margin:0 0 16px;padding:0;min-width:0}
legend,.etichetta{font-weight:700;font-size:18px;margin-bottom:8px;padding:0;color:var(--vs)}
.scelte{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
.scelta{position:relative;display:flex}
.scelta input{position:absolute;opacity:0;inset:0;margin:0}
.scelta span{flex:1;display:flex;flex-direction:column;justify-content:center;min-height:56px;border-radius:14px;border:2px solid var(--v);color:var(--v);text-align:center;font-size:20px;line-height:1.05;padding:6px 4px;cursor:pointer}
.scelta small{font-family:system-ui,sans-serif;font-weight:400;font-size:12px;margin-top:2px;white-space:nowrap}
.scelta input:checked+span{background:var(--v);color:#fff}
.scelta input:disabled+span{opacity:.35;border-style:dashed;cursor:not-allowed}
.nota-aversa{display:none;font-size:14px;color:var(--t2);margin:6px 0 0}
html[data-sede=aversa] .nota-aversa{display:block}
.campo{margin-bottom:14px}
.campo input{width:100%;font:inherit;font-size:18px;padding:12px 14px;border:2px solid #b9c9c6;border-radius:12px;background:#fff;color:var(--t)}
.campo input:focus{border-color:var(--v);outline:none}
.aiuto{font-size:14px;color:var(--t2);margin:4px 0 0}
.consenso{font-size:13px;color:var(--t2);margin:0 0 14px}
.errore-numero{display:none;color:#a4161a;font-size:14px;margin:6px 0 0;font-weight:600}
.campo.sbagliato input{border-color:#a4161a}
.campo.sbagliato .errore-numero{display:block}
.avviso{display:none;background:#fff3cd;border:2px solid #a4161a;border-radius:12px;padding:10px 12px;margin:0 0 14px;color:#5c0b0d;font-weight:600}
#modulo-errore:target{display:block}
.solo-prova{display:none}
html[data-sede=prova] .solo-prova{display:block}
html[data-sede=prova] .scegli-sede{display:none}
.js:not(.kv-s) .passo-2,.js:not(.kv-s) .passo-3,.js:not(.kv-p) .passo-3{display:none}
.esca{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}
.whatsapp{text-align:center;margin:16px 0 0}
`

const SEZIONI = `
.linguette>input{position:absolute;opacity:0}
.linguette>label{display:inline-block;padding:8px 16px;margin:0 4px 12px 0;border-radius:999px;border:2px solid var(--v);color:var(--v);font-weight:700;cursor:pointer}
#g-nido:checked+label,#g-infanzia:checked+label,#g-primaria:checked+label{background:var(--v);color:#fff}
.linguette>input:focus-visible+label{outline:3px solid var(--g)}
.pannello{display:none}
#g-nido:checked~.pannelli [data-giornata=nido],#g-infanzia:checked~.pannelli [data-giornata=infanzia],#g-primaria:checked~.pannelli [data-giornata=primaria]{display:block}
.momento img{border-radius:14px;aspect-ratio:4/3;object-fit:cover;width:100%}
.momento [data-foto]{display:none}
.momento [data-foto=base]{display:block}
html[data-sede=giugliano] .momento[data-alt~=giugliano] [data-foto=base],html[data-sede=aversa] .momento[data-alt~=aversa] [data-foto=base],html[data-sede=cesa] .momento[data-alt~=cesa] [data-foto=base]{display:none}
html[data-sede=giugliano] .momento [data-foto=giugliano],html[data-sede=aversa] .momento [data-foto=aversa],html[data-sede=cesa] .momento [data-foto=cesa]{display:block}
.momento h3{margin-top:10px;font-size:21px}
.momento p{margin:0;font-size:15px}
.elenco{list-style:none;margin:0;padding:0}
.elenco li{position:relative;padding:8px 0 8px 40px;border-bottom:1px solid #f0dcc6}
.elenco li::before{content:"✓";position:absolute;left:0;top:7px;width:28px;height:28px;border-radius:50%;background:var(--g);color:var(--vs);font-weight:700;text-align:center;line-height:28px}
.genitori .scorre>*{display:flex;flex-direction:column}
.stelle{color:#e0a800;letter-spacing:2px;font-size:18px}
blockquote{margin:6px 0 10px;font-size:15px;flex:1}
.firma{font-size:13px;color:var(--t2)}
html[data-sede=giugliano] [data-recensione=giugliano],html[data-sede=aversa] [data-recensione=aversa],html[data-sede=cesa] [data-recensione=cesa]{order:-1}
details{background:var(--b);border-radius:14px;margin-bottom:10px;padding:0 16px}
summary{cursor:pointer;font-weight:700;padding:14px 0;color:var(--vs);font-size:18px}
details p{margin:0 0 14px}
video{width:100%;border-radius:12px;margin-bottom:14px;background:#000}
.numeri{background:var(--v);color:#fff}
.numeri h2{color:var(--g)}
.cifre{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-bottom:18px}
.cifra{display:block;font-size:40px;line-height:1;color:var(--g)}
.cifra.parola{font-size:27px;line-height:1.15}
.cifre p{margin:0;font-size:15px}
.numeri figure img{border-radius:var(--r)}
.numeri figcaption{color:#d7ebe7}
.sedi .elenco-sedi{display:flex;flex-direction:column;gap:18px}
html[data-sede=giugliano] [data-sede-scheda=giugliano],html[data-sede=aversa] [data-sede-scheda=aversa],html[data-sede=cesa] [data-sede-scheda=cesa]{order:-1}
.sede .scorre img{border-radius:12px;aspect-ratio:4/3;object-fit:cover;width:100%}
.sede address{font-style:normal;color:var(--t2);font-size:15px;margin:4px 0 8px}
.servizi{display:flex;gap:6px;flex-wrap:wrap;margin:0 0 8px;padding:0;list-style:none}
.servizi li{background:var(--c);border-radius:999px;padding:2px 10px;font-size:14px;font-weight:600;color:var(--vs)}
.sede .elenco li{padding:4px 0 4px 32px;border:0;font-size:15px}
.sede .elenco li::before{width:22px;height:22px;line-height:22px;font-size:13px;top:5px}
.google{font-size:14px;margin:6px 0 12px}
.passi{counter-reset:p;list-style:none;margin:0;padding:0}
.passi li{counter-increment:p;position:relative;padding:4px 0 16px 52px;min-height:40px}
.passi li::before{content:counter(p);position:absolute;left:0;top:0;width:38px;height:38px;border-radius:50%;background:var(--v);color:var(--g);font:700 22px/38px KvBarlow,sans-serif;text-align:center}
`

const FISSI = `
.piede{background:var(--vs);color:#d7ebe7;font-size:13px;padding:24px 0}
.piede.con-fisso{padding-bottom:110px}
.unito{white-space:nowrap}
.piede a,.piede button{color:#fff}
.piede button{background:none;border:0;font:inherit;text-decoration:underline;padding:0;cursor:pointer}
html:not(.js) #rivedi-cookie{display:none}
.fisso{position:fixed;left:12px;right:12px;bottom:max(12px,env(safe-area-inset-bottom));z-index:5;display:none;max-width:520px;margin:0 auto}
.js .fisso.visibile{display:block}
.biscotti{position:fixed;left:0;right:0;bottom:0;z-index:6;background:#fff;box-shadow:0 -2px 12px rgba(0,0,0,.15);padding:8px 12px max(8px,env(safe-area-inset-bottom));font-size:13px;line-height:1.3;display:none;align-items:center;gap:8px}
.biscotti.aperto{display:flex}
.biscotti p{margin:0;flex:1}
.biscotti div{display:flex;gap:6px}
.biscotti button{font:700 14px system-ui,sans-serif;border-radius:999px;padding:8px 12px;border:2px solid var(--v);background:#fff;color:var(--v);cursor:pointer;white-space:nowrap}
.biscotti button.si{background:var(--v);color:#fff}
@media (prefers-reduced-motion:reduce){html{scroll-behavior:auto}}
`

const GRAZIE = `
body{min-height:100vh;min-height:100dvh;display:flex;flex-direction:column}
main.grazie{flex:1}
.grazie{padding:32px 0}
.grazie .spunta{width:64px;height:64px;border-radius:50%;background:var(--v);color:var(--g);font:700 40px/64px system-ui,sans-serif;text-align:center}
.grazie p{font-size:19px}
#non-riuscito{display:none}
#non-riuscito:target{display:block}
#non-riuscito:target~.riuscito{display:none}
`

export const CSS_VISITA = (BASE + PRIMO_SCHERMO + MODULO + SEZIONI + FISSI).replace(/\n/g, '')
export const CSS_GRAZIE = (BASE + FISSI + GRAZIE).replace(/\n/g, '')
