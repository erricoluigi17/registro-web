import { chromium } from 'playwright'
import sharp from 'sharp'
const U='http://localhost:3177/visita/zz-prova', b=await chromium.launch()
const foto=[]
async function pag(o={}){const c=await b.newContext({viewport:{width:390,height:844},locale:'it-IT',...o}),p=await c.newPage();p.err=[];p.on('pageerror',e=>p.err.push(e.message));p.on('console',m=>m.type()==='error'&&!/ERR_CONNECTION|Failed to load/.test(m.text())&&p.err.push(m.text().slice(0,300)));await p.goto(U,{waitUntil:'load',timeout:90000});await p.waitForTimeout(1500);return p}
const s=async(p,n)=>foto.push([n,await p.screenshot()])

const api=async c=>c.route('**/api/**',r=>r.fulfill({status:200,contentType:'application/json',body:r.request().url().includes('/me')||r.request().url().includes('identit')?JSON.stringify({id:'u-1',userId:'u-1',role:'parent',ruolo:'genitore',success:true,user:{id:'u-1'}}):'{}'}))
const m=await pag();await api(m.context());await m.click('#v-menu');await m.waitForTimeout(900);await s(m,'menu');
console.log('menu:',await m.locator('nav').count(),m.url(), m.err.slice(0,2))
for(const [w,hh] of [[360,640],[1280,800]]){const x=await pag({viewport:{width:w,height:hh}});for(const k of ['attese','moduli','appello']){await x.click('#v-'+k);await x.waitForTimeout(500);if(k==='moduli')await x.click('#a-errore');await x.waitForTimeout(500);await s(x,k+w)}
 console.log(w,'scorrimento laterale:',await x.evaluate(()=>document.documentElement.scrollWidth-innerWidth))}
const nf=await b.newPage({viewport:{width:360,height:640}});await nf.goto('http://localhost:3177/visita/non-esiste',{waitUntil:'load',timeout:90000}).catch(e=>console.log(e.message));await nf.waitForTimeout(2600);await s(nf,'nf');console.log('nf',nf.url(),await nf.evaluate(()=>document.documentElement.scrollWidth-innerWidth))
const of=await b.newPage({viewport:{width:360,height:640}});await of.goto('http://localhost:3177/offline',{waitUntil:'load',timeout:90000});await of.waitForTimeout(1200);await s(of,'offline')
const f=await pag();const cdp=await f.context().newCDPSession(f);await cdp.send('Emulation.setCPUThrottlingRate',{rate:4});
const mis=async(n,fa)=>{const g=f.evaluate(()=>new Promise(r=>{const d=[];let u=performance.now();const z=u+1300;const q=t=>{d.push(t-u);u=t;t<z?requestAnimationFrame(q):r(d)};requestAnimationFrame(q)}));await fa();const d=(await g).slice(1).sort((a,b)=>b-a);console.log(n,'oltre 33ms:',d.filter(x=>x>34).length,'/',d.length,'peggiore',Math.round(d[0]))}
for(const k of ['attese','elenco','moduli'])await mis(k,()=>f.click('#v-'+k));await mis('passo',()=>f.click('#avanti'));await mis('avviso',()=>f.click('#a-fatto'));await mis('finestra',()=>f.click('#finestra'));
await b.close()
const w=260,hh=Math.round(w*844/390),N=6
for(let g=0;g*12<foto.length;g++){const f=foto.slice(g*12,g*12+12);await sharp({create:{width:w*N,height:hh*Math.ceil(f.length/N),channels:3,background:'#888'}}).composite(await Promise.all(f.map(async([,x],i)=>({input:await sharp(x).resize(w-4,hh-4,{fit:'contain',background:'#888'}).toBuffer(),left:(i%N)*w,top:Math.floor(i/N)*hh})))).png().toFile(`.superpowers/foglio2${g}.png`)}
console.log(foto.map(x=>x[0]).join(' | '))
