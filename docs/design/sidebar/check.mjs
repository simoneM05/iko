// Tries semplice.html headless: node docs/design/sidebar/check.mjs 1 (then 2 and 3).
// CHROMIUM=path of the browser, SHOTS=folder for the pictures.
import fs from 'fs';import {createRequire} from 'module';
const r=createRequire(import.meta.url),d=new URL('../../../node_modules/.pnpm/',import.meta.url).pathname,f=fs.readdirSync(d).find(x=>/^playwright-core@/.test(x)),pw=r(d+f+'/node_modules/playwright-core');
const b=await pw.chromium.launch({executablePath:process.env.CHROMIUM||'/usr/bin/chromium',headless:true}),p=await b.newPage({viewport:{width:1360,height:900}});p.setDefaultTimeout(1500);const errs=[];p.on('pageerror',e=>errs.push(e.message));
const O=process.env.SHOTS;await p.goto(new URL('semplice.html',import.meta.url).href);
const shot=n=>O&&p.screenshot({path:O+'/'+n+'.png'}),cnt=s=>p.locator(s).count(),ev=x=>p.evaluate(x),w=t=>p.waitForTimeout(t);
const T=async(n,fn)=>{try{const v=await fn();console.log(v===true?'ok  ':'FAIL',n,v===true?'':JSON.stringify(v))}catch(e){console.log('FAIL',n,e.message.split('\n')[0])}};
const order=()=>ev(()=>[...document.querySelectorAll('.kids.open [data-ol]')].map(e=>+e.dataset.chat)),projs=()=>ev(()=>PO.join());
const ctr=async s=>{const x=await p.locator(s).last().boundingBox();return[x.x+x.width/3,x.y+x.height/2,x]};
const dragTo=async(a,x,y,stop)=>{const[ax,ay]=await ctr(a);await p.mouse.move(ax,ay);await p.mouse.down();await p.mouse.move(ax+4,ay+8,{steps:3});await p.mouse.move(x,y,{steps:6});if(stop)await stop();await p.mouse.up();await w(200)};
const row=i=>`.kids.open [data-chat="${i}"]`;const reset=async(s='day')=>{await ev(`scene('${s}')`);await w(50)};
await w(300);if(process.argv[2]==='1')await shot('n1');
const part=process.argv[2];
if(part==='1'){await T('drag a chat down',async()=>{const o=await order(),[x,,bx]=await ctr(row(o[3]));await dragTo(row(o[1]),x,bx.y+bx.height-4,()=>shot('n2'));const n=await order();return n.indexOf(o[1])===3||[o,n]});
await T('ctrl z puts it back',async()=>{const o=await order();await p.keyboard.press('Control+z');await w(200);const n=await order();return n[1]===o[3]||[o,n]});
await T('dragging does not open the chat',async()=>await p.locator('.sh b').first().innerText()==='Pagamento come ospite senza registrazione');
await T('drop among pinned pins',async()=>{const o=await order(),[x,,bx]=await ctr(row(o[0]));await dragTo(row(o[3]),x,bx.y+4);return await ev(`!!by(${o[3]}).pin`)});
await T('drop below unpins',async()=>{const o=await order(),[x,,bx]=await ctr(row(o[3]));await dragTo(row(o[0]),x,bx.y+bx.height-4);return !(await ev(`!!by(${o[0]}).pin`))});
await reset();
await T('other project refuses',async()=>{const o=await order(),[x,y]=await ctr('[data-proj="2"]');let said;await dragTo(row(o[2]),x,y,async()=>{said=await p.locator('.ghost small').innerText()});const n=await order();return said==='La chat resta nel suo progetto'&&o.join()===n.join()||said});
await T('escape cancels a drag',async()=>{const o=await order(),[x,,bx]=await ctr(row(o[3]));await dragTo(row(o[1]),x,bx.y+20,()=>p.keyboard.press('Escape'));return o.join()===(await order()).join()&&!(await cnt('.ghost'))});
await T('move a project',async()=>{const[ax,ay]=await ctr('[data-proj="3"]');await p.mouse.move(ax,ay);await p.mouse.down();await p.mouse.move(ax,ay-10,{steps:3});const[,,bx]=await ctr('[data-proj="0"]');await p.mouse.move(ax,bx.y+4,{steps:5});await shot('n3');await p.mouse.up();await w(200);return await projs()==='3,0,1,2,4,5'||await projs()});
await T('project still open after',async()=>await cnt('.kids.open')===1);
await T('alt arrow moves a chat',async()=>{const o=await order();await p.locator(row(o[1])).focus();await p.keyboard.press('Alt+ArrowDown');await w(200);const n=await order();await p.keyboard.press('Alt+ArrowUp');await w(200);return n[2]===o[1]&&(await order()).join()===o.join()});
await T('drag to the sheet opens beside',async()=>{const o=await order(),x=await p.locator('#sheets').boundingBox();await dragTo(row(o[3]),x.x+x.width*.7,x.y+300,()=>shot('n4'));return await cnt('.sheet')===2});
await reset();
}
if(part==='2'){await T('ctrl and shift click choose',async()=>{const o=await order();await p.click(row(o[1]),{modifiers:['Control']});await p.click(row(o[3]),{modifiers:['Shift']});await shot('n5');return await ev('K.set.size')===3||await ev('K.set.size')});
await T('chosen move together',async()=>{await reset();const o=await order();await p.click(row(o[1]),{modifiers:['Control']});await p.click(row(o[2]),{modifiers:['Control']});const[x,,bx]=await ctr(row(o[3]));await dragTo(row(o[1]),x,bx.y+bx.height-4,()=>shot('n6'));const n=await order();return n[2]===o[1]&&n[3]===o[2]||[o,n]});
await T('project box takes all',async()=>{await reset();await p.click('[data-vmenu]');await p.click('#menu [data-m=pick]');await p.click('[data-pickall="4"]');return await ev('K.set.size')===await ev('L().filter(c=>c.p===4).length')});
await T('colour many',async()=>{await p.click('[data-many=col]');await p.click('#menu [data-col=teal]');return await ev('C.filter(c=>c.col==="teal").length')===15});
await T('delete many asks first',async()=>{const n=await ev('C.length');await p.click('[data-many=del]');await shot('n7');if(await ev('C.length')!==n)return'early';await p.click('[data-dyes]');return await ev('C.length')===n-15});
await reset();

}
const M=async(m)=>{await p.click('[data-vmenu]');await p.click(`#menu [data-m=${m}]`)};
if(part==='3'){await T('foot menu fits', async()=>{await p.click('[data-vmenu]');await shot('s4');const b=await p.locator('#menu').boundingBox();await p.keyboard.press('Escape');return b.y>0&&b.y+b.height<900});
await T('working one is not archived',async()=>{await p.click('.kids.open .row:has(.grid)',{button:'right'});await p.click('#menu [data-m=arch]');return(await p.locator('.toast span').innerText()).startsWith('È al lavoro')});
await T('archive and back',async()=>{const o=await order(),id=await ev(`${JSON.stringify(o)}.find(i=>!by(i).st&&i!==sel)`);await p.click(row(id),{button:'right'});await p.click('#menu [data-m=arch]');await M('arch');if(await cnt('[data-back]')!==1)return'view';await p.click('[data-back]');await p.keyboard.press('Escape');return(await order()).includes(id)});
await T('rename',async()=>{const o=await order();await p.dblclick(row(o[2])+' .t');await p.keyboard.type('Nome nuovo');await p.keyboard.press('Enter');return await ev(`by(${o[2]}).t`)==='Nome nuovo'});
await reset();
await T('pr view',async()=>{await M('pr');await shot('s5');const n=await cnt('.row.pr');await p.keyboard.press('Escape');return n===4&&await cnt('.proj')===6});
await T('by date and back',async()=>{await M('date');await shot('s6');const a=await cnt('.lab');await M('proj');return a>=4&&await cnt('.proj')===6});
await T('one project, esc',async()=>{await p.click('.more[data-focus="0"]');const a=await cnt('.focus');await p.keyboard.press('Escape');return a===1&&await cnt('.focus')===0});
await T('search',async()=>{await p.keyboard.press('Control+k');await p.keyboard.type('email');const n=await cnt('.list [data-chat]');await shot('s7');await p.keyboard.press('Escape');return n>0&&await cnt('[data-q]')===0});
await T('search by click',async()=>{await p.click('[data-find]');await p.keyboard.type('ric');const v=await p.inputValue('[data-q]');await p.click('[data-find]');return v==='ric'&&await cnt('[data-q]')===0});
await T('waiting seen on a closed project, answer clears it',async()=>{if(await cnt('[data-proj="2"] .wait')<1)return'none';await p.click('[data-proj="2"]');await w(300);await p.click('.kids.open .row:has(.wait)');await shot('s8');await p.click('[data-ok]');return await cnt('#side .wait')===0});
await T('close and open',async()=>{await p.click('.foot [data-side]');await w(300);const a=await ev(()=>win.classList.contains('closed'));await p.click('.sh [data-side]');return a&&!(await ev(()=>win.classList.contains('closed')))});
await reset('busy');await w(300);await shot('s9');await reset('new');await shot('s10');await reset();await p.click('#theme');await w(200);await shot('s11');
await p.setViewportSize({width:420,height:900});await T('narrow',async()=>await ev(()=>document.documentElement.scrollWidth<=innerWidth));
}
console.log('errors',errs);await b.close();
