/* ---------- Storage and sign-in. Trips live in Supabase. The key below is
   public by design: the database answers only a signed-in account that is on
   its owner list (see supabase/). ---------- */
const API='https://bhdzzohjzexevzphoerx.supabase.co',KEY='sb_publishable__IiOfN_NpVjcVkvuK4WpEg_taaqeUlQ';
let pushKey='',device='';
const COLS=['trips','options','bookings','days','expenses','reports','settings','notes','photos'];
const data=Object.fromEntries(COLS.map(c=>[c,{}]));
let state='loading',problem='',writes=0,loading=false;
const mem=(k,v)=>{try{if(v===undefined)return JSON.parse(localStorage.getItem(k));v===null?localStorage.removeItem(k):localStorage.setItem(k,JSON.stringify(v))}catch{return null}};
let session=mem('wt-session'),renewing=null;
async function http(path,body,token){
  let r;
  try{r=await fetch(API+path,{method:'POST',headers:{apikey:KEY,'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(body)})}
  catch{throw{code:'offline'}}
  const j=await r.json().catch(()=>null);
  if(!r.ok)throw{code:r.status==401?'signed_out':r.status>=500?'server':j?.error_code||j?.code||'refused',status:r.status};
  return j;
}
const keep=j=>{session=j?.access_token?{token:j.access_token,refresh:j.refresh_token,until:Date.now()+(j.expires_in-60)*1000,email:j.user?.email||session?.email||''}:null;mem('wt-session',session)};
function signOut(){keep(null);people=null;fresh=peeked=false;rawContacts=[];cstate='';opened.clear();for(const c of COLS)data[c]={};
  try{Object.keys(localStorage).filter(k=>k.startsWith('wt:')).forEach(k=>localStorage.removeItem(k))}catch{}
  dropWaiting();state='signin';problem='';location.hash='';render()}
const renew=()=>renewing??=http('/auth/v1/token?grant_type=refresh_token',{refresh_token:session.refresh}).then(keep,e=>{
  if(!['offline','server'].includes(e.code)&&e.status!=429){keep(null);state='signin';render();throw{code:'signed_out'}}throw e}).finally(()=>renewing=null);
async function rpc(name,body={}){
  if(!session)throw{code:'signed_out'};
  if(Date.now()>session.until)await renew();
  try{return await http('/rest/v1/rpc/'+name,body,session.token)}
  catch(e){if(e.code!='signed_out')throw e;await renew();return http('/rest/v1/rpc/'+name,body,session.token)}
}
// Days saved without a signal: {id: fields}. They show in the app at once and are sent after the next good load.
const unsent=()=>mem('wt:unsent')||{};
const overlay=()=>{for(const[id,v]of Object.entries(unsent()))if(data.trips[v.tripId])data.days[id]={...data.days[id],...v,id}};
function keepDay(id,v){mem('wt:unsent',{...unsent(),[id]:v});if(!unsent()[id])return false;overlay();return true}
const sentDay=(id,v)=>{const u=unsent();if(v&&JSON.stringify(u[id])!=JSON.stringify(v))return;delete u[id];mem('wt:unsent',Object.keys(u).length?u:null)};
let sending=false;
async function sendDays(){
  if(sending)return;sending=true;let n=0;
  try{for(const[id,v]of Object.entries(unsent())){if(!data.trips[v.tripId])continue;await store.save('days',id,v);sentDay(id,v);n++}}catch{}
  finally{sending=false}
  if(n){last='';render();toast(n==1?'Your saved day was sent':'Your saved days were sent')}
}
const store={
  id:()=>Math.random().toString(36).slice(2,10)+Date.now().toString(36).slice(-4),
  async save(c,id,v){
    writes++;
    try{const d=await rpc('app_save',{p_collection:c,p_id:id,p_data:v});if(data[c])data[c][id]={...d,id};render()}
    finally{writes++}
  },
  async hide(c,id){
    writes++;
    try{await rpc('app_hide',{p_collection:c,p_id:id});delete data[c][id];
      if(c=='trips')for(const k of COLS)for(const[i,v]of Object.entries(data[k]))if(v.tripId==id)delete data[k][i];render()}
    finally{writes++}
  },
  checkNow:async()=>{const d=await rpc('app_check_now');data.settings.claude={...d,id:'claude'};render()},
  deviceOn:s=>rpc('app_device_on',{p_endpoint:s.endpoint,p_keys:s.toJSON().keys}),
  deviceOff:e=>rpc('app_device_off',{p_endpoint:e}),
  testNotice:()=>rpc('app_test_notice'),
  contacts:after=>rpc('app_contacts',{p_after:after}),
  // The last copy of the trips stays on this phone, so the app opens at once and works without a signal. Signing out removes it.
  open(){const c=mem('wt:docs');if(!c?.docs)return;fillIn(c);state='ready';firstTab()},
  async load(){
    if(loading)return;loading=true;const w=writes;
    try{
      const r=await rpc('app_load');pushKey=r.pushKey||'';
      if(w!=writes&&state=='ready')return;
      fillIn(r);mem('wt:docs',r.allowed?{docs:r.docs,pushKey,at:Date.now()}:null);
      if(state!='ready'&&r.allowed)firstTab();state=r.allowed?'ready':'waiting';problem='';if(r.allowed)setTimeout(()=>{sendDays();sendPhotos()});
    }catch(e){
      if(e?.code=='signed_out')state='signin';
      else{problem=explain(e);if(state!='ready')state='blocked'}
    }finally{loading=false;render()}
  }
};
const explain=e=>({
  signed_out:'You are signed out. Sign in and try again.',
  offline:'The database could not be reached. Check your connection. Supabase also pauses a free database after about a week without use, and Claude can turn it back on.',
  invalid_credentials:'That email and password do not match.',
  email_not_confirmed:'Open the confirmation email first, then sign in.',
  over_email_send_rate_limit:'Too many emails were sent. Wait an hour and try again.',
  over_request_rate_limit:'Too many tries. Wait a few minutes.',
  email_address_invalid:'Check the email address.',validation_failed:'Check the email address and password.'
}[e?.code]||'The database did not answer. Try again in a moment.');
const fillIn=r=>{pushKey=r.pushKey||'';for(const c of COLS)data[c]={};for(const d of r.docs)if(data[d.collection])data[d.collection][d.id]={...d.data,id:d.id};overlay()};
const list=(c,trip)=>Object.values(data[c]).filter(x=>x.tripId===trip);

/* ---------- Helpers ---------- */
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const https=u=>/^https:\/\//.test(u||'')?u:'';
const num=v=>v===''||v==null||isNaN(v)?null:Number(v);
const cents=n=>Math.round(n*100)/100;
const usd=n=>num(n)==null?'No price':num(n).toLocaleString('en-US',{style:'currency',currency:'USD'});
const iso=d=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
const today=()=>iso(new Date());
const day=s=>{const[y,m,d]=(s||'').split('-').map(Number);return new Date(y,m-1,d)};
const fmt=(s,o)=>s?day(s).toLocaleDateString('en-US',o):'';
const short=s=>fmt(s,{weekday:'short',month:'short',day:'numeric'});
const span=t=>`${short(t.start)} to ${short(t.end)}`;
const addDays=(s,n)=>{const d=day(s);d.setDate(d.getDate()+n);return iso(d)};
const gap=(a,b)=>Math.round((Date.UTC(...b.split('-').map((x,i)=>i==1?x-1:+x))-Date.UTC(...a.split('-').map((x,i)=>i==1?x-1:+x)))/864e5);
const hours=(a,b)=>{if(!a||!b)return 0;const m=x=>{const[h,n]=x.split(':');return h*60+ +n};let d=m(b)-m(a);if(d<0)d+=1440;return cents(d/60)};
const clock=t=>{if(!t)return'';let[h,m]=t.split(':');h=+h;return(h%12||12)+':'+m+(h<12?' AM':' PM')};
const plural=(n,w)=>n+' '+w+(n==1?'':'s');
const toast=m=>{const t=$('#toast'),s=$('#pic .say');if(s)s.textContent=m; // an open photo covers the toast
  t.textContent=m;t.hidden=false;clearTimeout(toast.t);toast.t=setTimeout(()=>t.hidden=true,3500)};
const fail=e=>'This may not have saved. '+(explain(e));

const gate=()=>state=='ready'?'':head()+'<div class="w">'+(state=='signin'?`<form class="auth" id="auth"><h2>Sign in</h2><label>Email<input id="a-email" type="email" autocomplete="username" required></label><label>Password<input id="a-pass" type="password" autocomplete="current-password" required></label><p class="warn" id="aerr" role="alert"></p><button class="btn">Sign in</button></form>`
  :state=='waiting'?'<p style="padding:24px 0">You are signed in, but this account has no access yet. Tell Claude in your project that you have signed in, then try again.</p><button class="btn" data-retry>Try again</button> <button class="txt" data-out>Sign out</button>'
  :`<p style="padding:24px 0">${esc(state=='loading'?'Loading your trips…':problem)}</p>${state=='blocked'?'<button class="btn" data-retry>Try again</button>':''}`)+'</div>';

/* ---------- Trip rules ---------- */
const KINDS={flight:'Flight',hotel:'Hotel',car:'Rental car'};
const CODES={T1:'Flight',T2:'Transportation (Lyft, cab)',T3:'Rental car',T4:'Hotel',T7:'Gasoline',T9:'Misc travel (Wi-Fi, other)'};
const KCODE={flight:'T1',hotel:'T4',car:'T3'};
const DAYK={travel:'Travel',service:'On site',both:'Travel and on site',off:'Personal, not charged'};
const needs=t=>Object.keys(KINDS).filter(k=>t.needs?.[k]!==false);
const books=(t,k)=>list('bookings',t.id).filter(b=>!k||b.kind===k).sort((a,b)=>(a.date||'').localeCompare(b.date||''));
const opts=(t,k)=>list('options',t.id).filter(o=>o.kind===k).sort((a,b)=>(a.order??99)-(b.order??99));
const pickOne=(t,k)=>{const o=data.options[t.picks?.[k]];return o&&o.tripId===t.id?o:null};
// Two picked legs count as the flight, shaped like one round trip option.
const picked=(t,k)=>{
  const a=k=='flight'&&pickOne(t,'flightOut'),b=k=='flight'&&pickOne(t,'flightBack');if(!a||!b)return pickOne(t,k);
  const f=t.fares?.[a.id+'|'+b.id],leg=o=>`${dayOf(o.depart)}: ${o.title}, ${legText(o)}`;
  return{id:a.id+'|'+b.id,title:a.title+' and '+b.title,detail:leg(a)+'. '+leg(b)+'.',price:f?.price??null,est:!!f?.est,arrive:a.arrive,leave:b.depart};
};
// Days on site. What the user entered always wins; blanks are worked out from the flight times, or from the
// trip dates until a flight is known. Landing by noon, or flying home at 3 PM or later, counts as a work day.
function siteDays(t){
  const n=gap(t.start,t.end),g=[n>1?addDays(t.start,1):t.start,n>1?addDays(t.end,-1):t.end];
  if(t.siteFrom&&t.siteTo)return{from:t.siteFrom,to:t.siteTo,assumed:''};
  const b=books(t,'flight'),src=b.some(x=>x.arrive||x.leave)?b:[picked(t,'flight')||{arrive:pickOne(t,'flightOut')?.arrive,leave:pickOne(t,'flightBack')?.depart}],ok=x=>/^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(x||'')&&x.slice(0,10)>=t.start&&x.slice(0,10)<=t.end;
  const arr=src.map(x=>x.arrive).filter(ok).sort()[0],lv=src.map(x=>x.leave).filter(ok).sort().at(-1);
  let from=t.siteFrom||(arr?addDays(arr.slice(0,10),arr.slice(11,16)<='12:00'?0:1):g[0]),to=t.siteTo||(lv?addDays(lv.slice(0,10),lv.slice(11,16)>='15:00'?0:-1):g[1]),by=arr&&!t.siteFrom||lv&&!t.siteTo?'flight times':'trip dates';
  if(from>to){if(t.siteFrom)to=from;else if(t.siteTo)from=to;else{[from,to]=g;by='trip dates'}}
  return{from,to,assumed:by};
}
const assumedNote=t=>{const a=t.start&&t.end&&siteDays(t).assumed;return a?`Assumed from ${a}`:''};
function tripDays(t){
  const out=[];if(!t.start||!t.end)return out;
  const n=Math.min(gap(t.start,t.end),60),{from,to}=siteDays(t);
  for(let i=0;i<=n;i++){
    const date=addDays(t.start,i),d=data.days[t.id+'_'+date]||{};
    const site=date>=from&&date<=to,edge=i==0||i==n;
    const kind=d.kind||(site?(edge?'both':'service'):'travel');
    const svc=hours(d.svcFrom,d.svcTo),out1=hours(d.outFrom,d.outTo),back=hours(d.backFrom,d.backTo);
    out.push({...d,date,n:i+1,kind,svc,out1,back,trv:out1+back,work:kind=='service'||kind=='both'});
  }
  return out;
}
// A hotel marked per diem goes on the report at the GSA lodging rate for every night away, with no booking or receipt.
// A hotel booking takes its place, at the higher of the bill and the GSA rate. Hotel expenses typed in replace it only
// when they add up to more, so the hotel is never charged twice or below the GSA rate.
const perDiemNights=t=>tripDays(t).slice(0,-1).filter(d=>d.kind!='off').length;
const hotelSpend=t=>list('expenses',t.id).filter(e=>e.code=='T4').reduce((n,e)=>n+(num(e.amount)||0),0);
const perDiemHotel=t=>!!t.hotelPerDiem&&perDiemNights(t)>0&&!books(t,'hotel').length&&!(hotelSpend(t)>cents((t.lodging||0)*perDiemNights(t)));
const noted=d=>!!(d.done||d.issues||d.settings||d.recs);
function report(t){
  const days=tripDays(t),now=today(),time=[],exp=[],miss=[];
  for(const d of days){
    if(d.kind=='off')continue;
    if(d.out1)time.push({date:d.date,desc:'Travel to Customer',from:d.outFrom,to:d.outTo,hours:d.out1});
    if(d.svc)time.push({date:d.date,desc:`Day ${d.n} - Service`,from:d.svcFrom,to:d.svcTo,hours:d.svc});
    if(d.back)time.push({date:d.date,desc:'Travel from Customer',from:d.backFrom,to:d.backTo,hours:d.back});
    if(t.mie){const full=d.work||d.trv>6;
      exp.push({date:d.date,code:'T5',desc:`Day ${d.n} - Meals and Incidentals`,vendor:'Per Diem',amount:cents(t.mie*(full?1:.75)),perDiem:true,note:full?'Full GSA rate':'75% of GSA rate',day:d.date});}
  }
  for(const b of books(t)){
    const l={date:b.date||t.start,code:KCODE[b.kind],desc:b.title||KINDS[b.kind],vendor:b.vendor||'',amount:num(b.total),receipt:!!b.receipt,edit:['booking',b.id],note:b.conf?'Confirmation '+b.conf:''};
    if(b.kind=='hotel'&&t.lodging&&!num(b.nights))miss.push('Number of nights for '+l.desc);
    if(b.kind=='hotel'&&t.lodging&&b.nights){const g=cents(t.lodging*b.nights);
      if(l.amount!=null&&g>l.amount){l.amount=g;l.desc=`GSA lodging rate, ${plural(b.nights,'night')}`;l.note=`Higher than the hotel bill of ${usd(b.total)}`}}
    exp.push(l);
  }
  if(perDiemHotel(t)&&t.lodging){const n=perDiemNights(t);exp.push({date:t.start,code:'T4',desc:`GSA lodging rate, ${plural(n,'night')}`,vendor:'Per Diem',amount:cents(t.lodging*n),perDiem:true,edit:['trip',t.id],note:hotelSpend(t)?`Higher than the hotel bill of ${usd(hotelSpend(t))}`:`${usd(t.lodging)} a night`})}
  for(const e of list('expenses',t.id))if(!(e.code=='T4'&&t.lodging&&perDiemHotel(t)))exp.push({date:e.date,code:e.code,desc:e.desc,vendor:e.vendor||'',amount:num(e.amount),receipt:!!e.receipt,edit:['expense',e.id],note:''});
  exp.sort((a,b)=>(a.date||'').localeCompare(b.date||'')||a.code.localeCompare(b.code));
  if(!t.so)miss.push('Sales order or project number');
  if(!t.mie)miss.push('GSA meal rate');
  if(!t.lodging&&(books(t,'hotel').length||perDiemHotel(t)))miss.push('GSA lodging rate');
  for(const d of days)if(d.date<=now){
    if(d.work&&!noted(d))miss.push('Notes for '+short(d.date));
    if(d.work&&!d.svc)miss.push('Service hours for '+short(d.date));
    if((d.kind=='travel'||d.kind=='both')&&!d.trv)miss.push('Travel hours for '+short(d.date));
  }
  for(const l of exp){if(l.amount==null)miss.push('Amount for '+l.desc);if(!l.perDiem&&!l.receipt)miss.push('Receipt for '+l.desc)}
  const parts=[],follow=[];
  for(const d of days){
    if(d.follow)follow.push(...d.follow.split('\n').map(s=>s.replace(/^[-•\s]+/,'').trim()).filter(Boolean));
    if(!noted(d))continue;
    parts.push(fmt(d.date,{month:'long',day:'numeric',year:'numeric'})+(d.title?' — '+d.title:'')+'\n'+[d.done,d.issues&&'Problems found: '+d.issues,d.settings&&'Settings: '+d.settings,d.recs&&'Recommendations: '+d.recs].filter(Boolean).join('\n'));
  }
  if(follow.length)parts.push('Follow-up items\n'+follow.map(f=>'- '+f).join('\n'));
  return{time,exp,miss,fix:fixes(t,days,exp),notes:parts.join('\n\n'),total:cents(exp.reduce((s,l)=>s+(l.amount||0),0))};
}
// The missing items again, one row for each thing to open. A day's notes and hours are one row.
function fixes(t,days,exp){
  const out=[],now=today(),trip=(text,f)=>out.push({text,at:`data-jump="${f}"`});
  if(!t.so)trip('Sales order or project number','so');
  if(!t.mie)trip('GSA meal rate','mie');
  if(!t.lodging&&(books(t,'hotel').length||perDiemHotel(t)))trip('GSA lodging rate','lodging');
  for(const d of days)if(d.date<=now){const m=[];
    if(d.work&&!noted(d))m.push('notes');
    if(d.work&&!d.svc)m.push('service hours');
    if((d.kind=='travel'||d.kind=='both')&&!d.trv)m.push('travel hours');
    if(m.length)out.push({text:short(d.date),sub:(x=>x[0].toUpperCase()+x.slice(1))(m.join(', ').replace(/, ([^,]*)$/,' and $1')),at:`data-form="day" data-date="${d.date}"`});
  }
  for(const l of exp){if(!l.edit||l.perDiem)continue;const[k,id]=l.edit,x=data[k+'s'][id],name=x?.title||x?.desc||l.desc,at=`data-form="${k}" data-id="${esc(id)}"`;
    if(k=='booking'&&x.kind=='hotel'&&t.lodging&&!num(x.nights))out.push({text:name,sub:'Number of nights',at});
    if(l.amount==null)out.push({text:name,sub:'Amount',at});
    if(!l.receipt)out.push({text:name,sub:'Receipt',at,got:k+'s:'+id});
  }
  return out;
}
const frozen=(t,r)=>JSON.stringify({customer:t.customer,contact:t.contact||'',so:t.so||'',time:r.time,expenses:r.exp.map(({edit,day,...l})=>l),notes:r.notes,total:r.total});
/* ---------- Where a trip stands ---------- */
const STEPS={new:'New',booking:'Booking',booked:'Booked',trip:'On trip',report:'To submit',done:'Done',cancelled:'Cancelled'};
const TABS={new:['New',g=>g=='new'],active:['Active',g=>g=='active'],submit:['To submit',g=>g=='submit'],done:['Done',g=>g=='done'],cancelled:['Cancelled',g=>g=='cancelled']};
// New until the trip has a service report, Active until it is over, To submit until the report is submitted, then Done.
// A cancelled trip can be archived, which takes it off the list. Settings shows the archived ones.
const srNo=t=>t.sr?.no||data.reports[t.id]?.kinesys||'';
const group=t=>t.archived?'archived':t.cancelled?'cancelled':status(t)=='done'?'done':!srNo(t)?'new':today()>t.end?'submit':'active';
const phase=t=>({done:'done',report:'submit',trip:'active'})[status(t)]||'new'; // before, during or after the trip
function status(t){
  const now=today(),rep=data.reports[t.id],ks=needs(t);
  if(rep?.submitted||t.completed||t.sr?.done)return'done';
  if(now>t.end||rep?.body)return'report';
  if(now>=t.start)return'trip';
  if(ks.every(k=>books(t,k).length))return'booked';
  return ks.some(k=>books(t,k).length||opts(t,k).length)?'booking':'new';
}
// What happens next: the words, the tab it is on, and whether it is the user's turn.
const next=t=>waits(t)[0]||calm(t);
// A cancelled trip has trips.cancelled = when. It also counts as completed, so reminders stop. The app can't cancel
// anything with the airline, hotel or Hertz: bookings stay listed until trips.cancelDone[booking id] is set.
const stillBooked=t=>books(t).filter(b=>!t.cancelDone?.[b.id]);
// Everything that waits on the user, most urgent first.
function waits(t){
  const now=today(),rep=data.reports[t.id],out=[],s=(text,tab,jump)=>out.push({text,tab,jump,you:true}),q=asks(t).length;
  if(t.cancelled){const l=t.archived?[]:stillBooked(t);if(l.length)s('Still booked: '+[...new Set(l.map(b=>KINDS[b.kind].toLowerCase()))].join(', ').replace(/, ([^,]*)$/,' and $1'),'trip');return out}
  if(status(t)=='done')return out;
  const ask=()=>q&&s(q==1?'Claude has a question':`Claude has ${q} questions`,'trip','ask');
  if(rep?.kinesys){s('Submit '+rep.kinesys+' in Kinesys','report');ask();return out}
  if(rep?.body){ask();return out}
  if(now>t.end){s('Review the report','report');ask();return out}
  const open=needs(t).filter(k=>!books(t,k).length&&!said(t,k)),names=a=>a.map(k=>KINDS[k].toLowerCase()).join(', ').replace(/, ([^,]*)$/,' and $1');
  const ready=open.filter(k=>bookAsked(t,k)&&t.confirm?.[k]);
  if(ready.length)s(`Tap yes in the chat to book your ${names(ready)}`,'bookings');
  if(now>=t.start){const d=tripDays(t).find(d=>d.date==now);if(d?.work&&!noted(d))s("Add today's notes",'days')}
  ask();
  const choose=open.filter(k=>opts(t,k).length&&!picked(t,k));if(choose.length)s('Choose a '+names(choose),'bookings');
  const mine=open.filter(k=>picked(t,k)&&!bookAsked(t,k));if(mine.length)s('Book your '+names(mine),'bookings');
  const lost=needs(t).filter(k=>said(t,k)?.note);if(lost.length)s(`No confirmation found for your ${names(lost)}`,'bookings');
  return out;
}
// Where the trip stands when nothing waits on the user.
function calm(t){
  const now=today(),rep=data.reports[t.id],s=(text,tab,you)=>({text,tab,you});
  if(t.cancelled)return s(t.archived?'Archived':'Cancelled','trip');
  if(status(t)=='done')return s(srNo(t)?`Report ${srNo(t)} ${(t.sr?.done&&t.sr.status||'submitted').toLowerCase()}`:'Done','report');
  if(rep?.body)return s('Report approved, waiting to be filed','report');
  const need=needs(t).filter(k=>!books(t,k).length),look=need.filter(k=>said(t,k)),open=need.filter(k=>!said(t,k)),names=a=>a.map(k=>KINDS[k].toLowerCase()).join(', ').replace(/, ([^,]*)$/,' and $1');
  if(now>=t.start){
    const d=tripDays(t).find(d=>d.date==now);
    if(!need.length)return s(`Day ${d?.n} of ${gap(t.start,t.end)+1}`,'trip');
  }
  const wait=open.filter(k=>bookAsked(t,k));
  if(wait.length)return s('Sent to Claude: '+names(wait),'bookings');
  if(look.length)return s(`Looking for your ${names(look)} confirmation`,'bookings');
  if(open.length)return s('Waiting for Claude to find options','bookings');
  const n=gap(now,t.start);return s('All booked. Leaves '+(n==1?'tomorrow':'in '+plural(n,'day')),'trip');
}
// A tap can start an email check right away. Everything that needs a trip's chat waits for the hourly check.
const later='at the next check, within the hour';
const soon=()=>{const c=data.settings.claude;return c?.askedAt&&c.askState&&c.askState!='not_set_up'?'right away, usually within a few minutes':later};
const claudeLine=()=>{const s=data.settings.claude;
  return s?.auto?`Claude checks this app on a schedule${s.lastCheck?'. Last check: '+new Date(s.lastCheck).toLocaleString('en-US',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}):''}.`:'Automatic checking is not on yet. Tell Claude in your project and it will pick this up.'};

const at=t=>new Date(t).toLocaleString('en-US',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
// "Check now" asks the server to start Claude's check. It counts as running until Claude records a newer check.
const checking=()=>{const c=data.settings.claude,a=c?.askedAt?Date.parse(c.askedAt):0;return a>Date.parse(c?.lastCheck||0)&&Date.now()-a<600000&&['sending','started'].includes(c.askState)};
const askProblem=()=>{const c=data.settings.claude;if(!c?.askedAt||Date.parse(c.askedAt)<=Date.parse(c.lastCheck||0))return'';
  return{not_set_up:'Check now is not connected yet.',busy:'Claude was asked too many times this hour.',failed:'Claude could not be reached.'}[c.askState]||(checking()?'':'Claude did not finish that check.')};
const checkBtn=()=>`<button class="chkb" data-check ${checking()?'disabled':''}>${checking()?'Checking…':'Check now'}</button>`;
const checkText=()=>{const c=data.settings.claude,p=askProblem();return checking()?'Claude is checking your email for bookings. This page updates by itself.':(p?p+' The hourly check will pick it up. ':'')+(c?.lastCheck?'Last checked '+at(c.lastCheck):'')};
const checkBar=()=>`<div class="chkbar"><span>${esc(checkText())}</span></div>`;

/* ---------- Settings and notifications ---------- */
const NOTICES={options:['Travel options are ready','When flights, hotels or cars are in the app'],question:['Claude has a question','When a trip is waiting on your answer'],missing:['Something may be missing','When Claude spots a gap or a change in your bookings or email'],booked:['Booking added','When Claude adds a booking to a trip'],leave:['Leaving tomorrow','9 AM Eastern, the day before a trip'],notes:["Today's work notes",'7 PM at the trip, on work days without notes'],fuel:['Fill the tank','About 2 hours before the rental car goes back'],report:['Trip report to review','9 AM Eastern, the day after you get home']};
const canPush=()=>'serviceWorker'in navigator&&'PushManager'in window&&'Notification'in window;
async function lookDevice(){
  let d;
  if(!canPush())d=/iPhone|iPad/.test(navigator.userAgent)&&!navigator.standalone?'home':'none';
  else if(Notification.permission=='denied')d='denied';
  else{const s=await(await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();d=s&&Notification.permission=='granted'?'on':'off';if(d=='on'&&device!='on')store.deviceOn(s).catch(()=>{})}
  if(d!=device){device=d;render()}
}
async function deviceOn(){
  if(!pushKey)throw{code:'server'};
  // The permission question has to come straight from the tap.
  if(await Notification.requestPermission()!='granted'){await lookDevice();return}
  const reg=await navigator.serviceWorker.ready,key=Uint8Array.from(atob(pushKey.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
  const s=await reg.pushManager.getSubscription()||await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key});
  await store.deviceOn(s);device='on';render();await store.testNotice();toast('Notifications are on');
}
async function deviceOff(){
  const s=canPush()&&await(await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();
  if(s){await store.deviceOff(s.endpoint);await s.unsubscribe()}device='off';
}
function settingsView(){
  const n=data.settings.notify||{},c=data.settings.claude;
  const phone={on:`<div class="row"><span><b>On for this phone</b></span><span class="btns"><button class="txt" data-testpush>Send a test</button><button class="txt" data-pushoff>Turn off</button></span></div>`,
    off:'<div class="row"><span><b>Off on this phone</b><small>Turn on to get the ones switched on below</small></span><button class="chkb" data-pushon>Turn on</button></div>',
    denied:'<div class="row"><span><b>Blocked on this phone</b><small>Allow them in iPhone Settings, under Notifications, Work travel</small></span></div>',
    home:'<div class="row"><span><b>Open the app from your Home Screen</b><small>In Safari, tap Share, then Add to Home Screen. Then open it from that icon and come back here</small></span></div>',
    none:'<div class="row"><span><b>Not available in this browser</b></span></div>'}[device]||'';
  return`<main class="w set">${st('Notifications')}<div class="sec">${phone}${Object.entries(NOTICES).map(([k,[t,d]])=>`<label class="row"><span><b>${t}</b><small>${d}</small></span><input type="checkbox" role="switch" class="sw" data-notice="${k}" ${n[k]===false?'':'checked'}></label>`).join('')}</div>`+
    st('Claude')+`<div class="sec"><div class="row"><span><b>${c?.auto?'Checks this app every hour':'Automatic checking is off'}</b><small>${esc(checkText())}</small></span>${checkBtn()}</div></div>`+
    (a=>a.length?st('Archived trips')+`<div class="sec">${a.map(t=>`<button class="row" data-go="t-${esc(t.id)}-trip"><span><b>${esc(t.customer)}</b><small>${esc(span(t))}</small></span>${icon('M9 6l6 6-6 6')}</button>`).join('')}</div>`:'')(trips().filter(t=>t.archived).sort((a,b)=>b.start.localeCompare(a.start)))+
    st('Account')+`<div class="sec"><div class="row"><span><b>Signed in</b>${session?.email?`<small>${esc(session.email)}</small>`:''}</span><button class="txt" data-out>Sign out</button></div></div></main>`;
}

/* ---------- Screens, laid out like the Orders app: tabs of cards, then one trip ---------- */
const icon=d=>`<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
const route=t=>t.to?`${t.from||'IAD'} to ${t.to}`:t.where||(t.source=='erp'?srNo(t):'Location not set yet');
const pill=s=>`<span class="pill" style="--c:var(--st-${s})">${STEPS[s]}</span>`;
let tab='active',query='';
const trips=()=>Object.values(data.trips);
function firstTab(){tab=['active','new','submit','done'].find(k=>trips().some(t=>TABS[k][1](group(t))))||'new'}
function items(){
  const q=query.trim().toLowerCase(),hit=t=>[t.customer,t.where,t.contact,t.so,t.from,t.to,t.ask,srNo(t)].join(' ').toLowerCase().includes(q);
  if(tab=='cancelled'&&!trips().some(t=>group(t)=='cancelled'))tab='done';
  const list=trips().filter(t=>q?!t.archived&&hit(t):TABS[tab][1](group(t))).sort((a,b)=>(status(a)=='done')-(status(b)=='done')||(status(a)=='done'?b.start.localeCompare(a.start):a.start.localeCompare(b.start)));
  const you=q?[]:trips().filter(t=>(t.cancelled||status(t)!='done')&&next(t).you).sort((a,b)=>a.start.localeCompare(b.start));
  const banner=you.length?`<button class="banner" data-go="t-${esc(you[0].id)}-${next(you[0]).tab}">${icon('M12 8v5M12 16.5v.1M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18')}<span>${you.length==1?`<b>${esc(you[0].customer)}</b>: ${esc(next(you[0]).text)}`:`<b>${you.length} trips</b> need you`}</span><b>Open ›</b></button>`:'';
  if(!list.length)return banner+`<div class="empty"><h2>${q?'No matches':tab=='new'?'No new trips':tab=='active'?'No active trips':tab=='submit'?'Nothing to submit':'Nothing here yet'}</h2><p>${q?'Try a different search.':tab=='done'?'Trips move here once their report is submitted.':tab=='submit'?'Trips with a service report wait here after you get back, until the report is submitted.':tab=='active'?'A trip moves here once it has a service report in Kinesys.':'Tap the plus button to add who you are visiting, where, and the dates.'}</p></div>`;
  return banner+list.map(t=>{const s=status(t),n=next(t),r=s=='new'||t.cancelled?null:report(t);
    return`<button class="card ${n.you?'you':''} ${cur?.id==t.id?'sel':''}" data-go="t-${esc(t.id)}-${n.you?n.tab:'trip'}"><span class="dot ${n.you?'on':''}"></span><span class="cb"><span class="ct"><b>${esc(t.customer)}</b><span>${esc(fmt(t.start,{month:'short',day:'numeric',...(t.start.slice(0,4)==today().slice(0,4)||t.start>today()?{}:{year:'numeric'})}))}</span></span><span class="cs">${q||tab=='new'||t.cancelled?pill(t.cancelled?'cancelled':s):''}<span>${esc(route(t))}</span>${r?.total?`<span>${usd(r.total)}</span>`:''}</span><span class="cm">${esc(n.text)}${(w=>w>1?`, and ${w-1} more`:'')(waits(t).length)}</span></span></button>`}).join('')+(q?'':checkBar());
}
const listView=()=>`<aside class="list"><div class="ctl"><input id="search" type="search" placeholder="Search customer, place, sales order" aria-label="Search trips" value="${esc(query)}"><div class="tabs" role="tablist">${Object.entries(TABS).map(([k,[l,f]])=>{const n=trips().filter(t=>f(group(t))).length;return k=='cancelled'&&!n?'':`<button role="tab" data-tab="${k}" aria-selected="${k==tab}">${l}${n?`<span class="n">${n}</span>`:''}</button>`}).join('')}</div></div><div id="items">${items()}</div></aside>`;
const st=(h,b='')=>`<div class="st"><h3>${h}</h3>${b}</div>`;
const inp=(t,f,l,ph,more='')=>`<div class="row"><label for="i-${f}">${l}</label><input class="in" id="i-${f}" data-field="${f}" value="${esc(t[f]??'')}" placeholder="${ph}" autocomplete="off" ${more}></div>`;
// Questions, suggestions and notes Claude leaves on a trip. Questions count as the user's turn until answered.
const drafts={};
const asks=t=>list('notes',t.id).filter(n=>n.kind=='question'&&!n.answer&&!n.closed);
function claudeNotes(t,past){
  const all=list('notes',t.id).sort((a,b)=>(a.kind=='note')-(b.kind=='note')||(a.createdAt||'').localeCompare(b.createdAt||'')),old=n=>n.closed||n.seen||n.answer&&n.handled;
  if(!all.length)return'';
  const one=n=>{const id=esc(n.id),o=Array.isArray(n.options)?n.options.slice(0,6):[],asks=n.kind!='note';
    return`<div class="sec p note ${asks&&!n.answer&&!old(n)?'ask':''}"><small class="kind">${{question:'Question',suggestion:'Suggestion'}[n.kind]||'Note'}</small>${n.title?`<h4>${esc(n.title)}</h4>`:''}${n.text?`<p class="notes">${esc(n.text)}</p>`:''}${
      n.answer?`<p><b>You answered:</b> ${esc(n.answer)}</p>${n.handled?'':`<p class="m">Claude picks this up ${later}. <button class="txt" data-reans="${id}">Change</button></p>`}`
      :old(n)?'':asks?`<div class="opts">${o.map((x,i)=>`<button data-ans="${id}" data-i="${i}">${esc(x)}</button>`).join('')}</div><div class="own"><textarea id="n-${id}" data-draft="${id}" rows="1" aria-label="Your own answer" placeholder="${o.length?'Or type your own answer':'Type your answer'}">${esc(drafts[n.id]||'')}</textarea><button class="chkb" data-sendans="${id}">Send</button></div>${n.kind=='suggestion'?`<button class="txt" data-seen="${id}">Dismiss</button>`:''}`
      :`<button class="txt" data-seen="${id}">Got it</button>`}</div>`};
  const now=all.filter(n=>!old(n)),was=all.filter(old);
  return past?was.length?`<details class="was"><summary>Earlier from Claude (${was.length})</summary>${was.map(one).join('')}</details>`:'':now.length?st('From Claude')+now.map(one).join(''):'';
}
// The checklist ticks itself from what is in the app. Only the rows without a link are ticked by hand (trips.checks),
// and the user's own rows are in trips.todos.
function checklist(t){
  const s=phase(t),nights=gap(t.start,t.end)>0,r=report(t),rep=data.reports[t.id],c=t.checks||{},go=[],on=[],after=[];
  const auto=(a,done,text,sub,tab,jump)=>a.push({done:!!done,text,sub,tab,jump}),hand=(a,key,text,sub)=>a.push({done:!!c[key],text,sub,key});
  const how=k=>{const b=books(t,k);return b.length?b.map(x=>x.title+(x.conf?', '+x.conf:'')).join('; ')+(b.every(x=>x.emailed)?'. Confirmed by email':'. No confirmation email seen yet'):said(t,k)?said(t,k).note?'Confirmation email not found':'Looking for the confirmation email':bookAsked(t,k)?t.confirm?.[k]?'Waiting for your yes in the chat':'Sent to Claude':picked(t,k)?'Chosen, not booked':opts(t,k).length?'Options are ready':'No options yet'};
  for(const k of needs(t))auto(go,books(t,k).length,KINDS[k],how(k),'bookings');
  if(nights&&!needs(t).includes('hotel')){if(books(t,'hotel').length)auto(go,1,'Hotel',how('hotel'),'bookings');else hand(go,'hotel','Hotel',said(t,'hotel')?how('hotel'):'You are booking this yourself')}
  auto(go,t.so,'Sales order or project number',t.so||'Needed for the service report','trip','so');
  if(asks(t).length)auto(go,0,'Answer Claude',plural(asks(t).length,'question')+' above','trip','ask');
  if(needs(t).includes('flight')||books(t,'flight').length)hand(go,'checkin','Check in for your flight','Opens 24 hours before it leaves');
  const work=tripDays(t).filter(d=>d.work),n=work.filter(noted).length;
  if(work.length)auto(on,n==work.length,'Work notes for each day',`${n} of ${plural(work.length,'day')}`,'days');
  if(needs(t).includes('car')||books(t,'car').length)hand(on,'fuel','Fill the tank','Before the rental car goes back');
  const bills=r.exp.filter(l=>!l.perDiem),have=bills.filter(l=>l.receipt).length;
  auto(after,bills.length&&have==bills.length,'Receipts',bills.length?`${have} of ${bills.length} saved`:'None yet','report');
  auto(after,rep?.body,'Approve the report','','report');
  auto(after,status(t)=='done','Submit it in Kinesys',srNo(t),'report');
  // A circle is for rows the user ticks. The rest open the place that settles them, and get a check mark once done.
  const row=x=>{const own=x.key||x.own,mark=`<i class="tick ${x.done?'on':''}">${x.done?icon('M5 12.5l4.5 4.5L19 7.5'):''}</i>`,i=`${own?mark:''}<span><b>${esc(x.text)}</b>${x.sub?`<small>${esc(x.sub)}</small>`:''}</span>`;
    return x.key||x.own?`<div class="ck ${x.done?'done':''}"><button role="checkbox" aria-checked="${x.done}" ${x.own?`data-todo="${esc(x.own)}"`:`data-ck="${x.key}"`}>${i}</button>${x.own?`<button class="x" data-untodo="${esc(x.own)}" aria-label="Delete ${esc(x.text)}">${icon('M6 6l12 12M18 6L6 18')}</button>`:''}</div>`
      :`<div class="ck ${x.done?'done':''}"><button ${x.jump?`data-jump="${x.jump}"`:`data-go="t-${esc(t.id)}-${x.tab}"`}>${i}${x.done?mark:icon('M9 6l6 6-6 6')}</button></div>`};
  // What is left for this part of the trip comes first. Everything else, done or for later, is one tap away.
  const own=(t.todos||[]).map(x=>({...x,own:x.id})),all=[...go,...on,...after,...own],now=[...(s=='new'?go:s=='active'?[...go.filter(x=>!x.key),...on]:after),...own].filter(x=>!x.done);
  const part=(name,a)=>a.length?`<p class="ckh">${name}</p>`+a.map(row).join(''):'';
  return st('To do',`<span class="m">${all.filter(x=>x.done).length} of ${all.length} done</span>`)+`<div class="folds"><div class="sec cks">${now.length?now.map(row).join(''):`<p class="m">Nothing to do ${s=='new'?'before you go':'right now'}.</p>`}<div class="own"><textarea id="n-todo" data-draft="todo${esc(t.id)}" rows="1" aria-label="New checklist item" placeholder="Add your own item">${esc(drafts['todo'+t.id]||'')}</textarea><button class="chkb" data-addtodo>Add</button></div></div>`+
    fold(t.id+'ckall',false,'Whole checklist','Before, during and after the trip',part('Before you go',go)+part('On the trip',on)+part('After you get back',after)+part('Your own',own),'sec cks')+'</div>';
}
// The trip's contact in the contact list: at the trip's company first, otherwise the only person with that name.
function whoIs(t){
  const n=plain(t.contact).trim();if(!n||!people)return null;
  const at=c=>c.people.find(p=>plain(p.name)==n),c=people.find(c=>c.id==t.companyId)||firm(t.customer),all=people.flatMap(c=>c.person&&plain(c.name)==n?[c]:c.people.filter(p=>plain(p.name)==n));
  return c&&at(c)||(all.length==1?all[0]:null);
}
// Who to call, and directions to the places the user drives to. A booked car goes back at its own address, which at
// some airports is not at the terminal. Hotel and car addresses are on the bookings; without one, the name is looked up.
const near=t=>(t.where||'').split(',').slice(1).map(x=>x.trim()).filter(x=>x&&!/^united states$/i.test(x)).join(', ');
function places(t){
  const h=books(t,'hotel'),c=books(t,'car').at(-1),out=[],add=(name,sub,to,jump)=>out.push({name,sub,to,jump});
  if(t.where)add('Plant',t.where,t.where);
  for(const b of h)add(b.title||'Hotel',b.address||near(t),b.address||[b.title,near(t)].filter(Boolean).join(', '));
  if(!h.length&&t.hotelAddr)add('Hotel',t.hotelAddr,t.hotelAddr);
  else if(ownHotel(t))add('Hotel','Add the one you booked','','hotelAddr');
  if(c?.address)add('Airport car return',c.address,c.address);
  else if(t.to)add('Airport',t.to,t.to+' airport');
  return out;
}
function atHand(t){
  const p=whoIs(t),m=tel(p?.mobile),o=tel(p?.phone),call=[m&&['tel:'+m,o?'Mobile':'Call','mobile'],o&&['tel:'+o,m?'Office':'Call','phone'],m&&['sms:'+m.split(';')[0],'Text','text']].filter(Boolean),rows=[];
  if(t.contact)rows.push(`<div class="hand who"><span><b>${esc(t.contact)}</b><small>${esc(p?.title||t.customer)}</small></span>${call.map(([u,l,i])=>`<a href="${esc(u)}" aria-label="${l} ${esc(t.contact)}">${icon(CI[i])}${l}</a>`).join('')}</div>`);
  for(const x of places(t))rows.push(`<div class="hand"><span><b>${esc(x.name)}</b>${x.sub?`<small>${esc(x.sub)}</small>`:''}</span>${x.jump?`<button data-jump="${x.jump}">Add</button>`:`<a href="https://maps.apple.com/?daddr=${esc(encodeURIComponent(x.to))}&amp;dirflg=d" target="_blank" rel="noopener" aria-label="Directions to ${esc(x.name)}">${icon(CI.maps)}Directions</a>`}</div>`);
  return rows.length?st('At hand')+`<div class="sec">${rows.join('')}</div>`:'';
}
function tripTab(t){
  const s=status(t),line=(a,b)=>`<div class="row"><small>${a}</small><span style="flex:none;max-width:65%;text-align:end">${b}</span></div>`;
  const sub=[t.so||'No sales order yet',t.mie?`GSA ${usd(t.mie)} meals`:'',t.lodging?`${usd(t.lodging)} lodging`:''].filter(Boolean).join(', ').replace(/\.00/g,'');
  return claudeNotes(t)+(s=='new'&&!books(t).length?checklist(t)+atHand(t):atHand(t)+checklist(t))+st('Details',`<button class="txt" data-form="trip" data-id="${esc(t.id)}">Edit trip</button>`)+`<div class="folds">`+fold(t.id+'info',false,'Dates, sales order and rates',esc(sub),
    line('Leave',esc(short(t.start)))+line('On site',(d=>d.length?esc(short(d[0].date)+(d.length>1?' to '+short(d.at(-1).date):'')):'Not set')(tripDays(t).filter(d=>d.work))+(assumedNote(t)?`<small class="asm">${assumedNote(t)}</small>`:''))+line('Return',esc(short(t.end)))+
    inp(t,'contact','Contact','Add contact')+inp(t,'so','Sales order or project','Add number')+inp(t,'mie','GSA meals per day','Add rate','inputmode="decimal"')+inp(t,'lodging','GSA lodging per night','Add rate','inputmode="decimal"')+(ownHotel(t)?inp(t,'hotelAddr','Your hotel','Name or address'):''),'sec')+
    fold(t.id+'ask',false,'Notes for Claude',esc(!t.ask?'Anything Claude should know':t.ask.length>60?t.ask.slice(0,57).trim()+'…':t.ask),`<textarea id="i-ask" data-field="ask" aria-label="Notes for Claude" placeholder="Anything Claude should know">${esc(t.ask??'')}</textarea>`,'sec')+'</div>'+
  claudeNotes(t,true)+(s=='done'&&(!t.completed||t.sr?.done)?'':`<button class="txt mid" data-complete>${s=='done'?'Move back to '+TABS[group({...t,completed:false})][0]:'Move to Done'}</button>`)+(s=='done'||data.reports[t.id]?.body?'':cancelAsk(t));
}
const bookedRow=(t,b,done)=>`<div class="bk"><div class="head"><h3>${esc(b.title)}</h3><span class="amt">${usd(b.total)}</span></div><p>${esc([KINDS[b.kind],b.vendor].filter(Boolean).join(', '))}</p>${b.conf?`<button class="chkb conf" data-copyconf="${esc(b.conf)}" aria-label="Copy confirmation ${esc(b.conf)}">${esc(b.conf)}${icon('M9 9h11v11H9zM5 15H4V4h11v1')}</button>`:''}${b.cancel?`<p class="m">${esc(b.cancel)}</p>`:''}${done==null?'':`<button class="${done?'txt':'btn b2 wide'}" data-bkdone="${esc(b.id)}">${done?'Mark as still booked':'Mark as cancelled'}</button>`}</div>`;
// Shows what stays booked before the trip is cancelled.
function cancelAsk(t){
  if(armed!='cancel')return`<button class="txt mid" data-cancel>Cancel this trip</button>`;
  const l=books(t);
  return`<div class="sec p cancel" id="cancel"><h3>Cancel this trip?</h3>${l.length?`<p>This does not cancel what you booked. These stay booked until they are cancelled too:</p><ul>${l.map(b=>`<li><b>${esc(b.title)}</b>, ${usd(b.total)}</li>`).join('')}</ul>`:'<p>Nothing is booked, so there is nothing else to cancel.</p>'}<p class="m">The trip moves to Cancelled and its reminders stop. You can bring it back.</p><button class="btn wide" data-cancelyes>Cancel the trip</button><button class="btn b2 wide" data-cancelno>Keep the trip</button></div>`;
}
function cancelledView(t){
  const l=stillBooked(t),done=books(t).filter(b=>t.cancelDone?.[b.id]),mine=l.some(b=>b.kind=='flight'),ours=l.some(b=>b.kind!='flight');
  return`<div class="dt"><div><p class="m">${esc(route(t))}, ${esc(span(t))}</p><p class="now">Cancelled ${esc(at(t.cancelled))}${t.archived?', archived':''}</p></div></div>`+
    (l.length?st('Still booked')+`<div class="sec p"><p>${[mine&&'Cancel the flight yourself with the airline.',ours&&`Claude asks you in the chat about cancelling the ${[...new Set(l.filter(b=>b.kind!='flight').map(b=>KINDS[b.kind].toLowerCase()))].join(' and ')}, usually within the hour.`].filter(Boolean).join(' ')}</p></div><div class="sec fold open cancel"><div>${l.map(b=>bookedRow(t,b,false)).join('')}</div></div>`
      :`<div class="sec p" style="margin-top:14px"><p>${done.length?'Everything you booked is marked as cancelled.':'Nothing was booked for this trip.'}</p></div>`)+
    (done.length?st('Cancelled')+`<div class="sec fold open cancel"><div>${done.map(b=>bookedRow(t,b,true)).join('')}</div></div>`:'')+
    (books(t).length?`<p class="m">If a cost can't be refunded and belongs on a report, tell Claude.</p>`:'')+
    `<button class="btn b2 wide" data-uncancel>Bring this trip back</button>`+(t.archived?'':l.length?'<p class="m mid2">You can archive this trip once everything above is marked as cancelled.</p>':'<button class="txt mid" data-archive>Move to Archived</button>')+
    st('Photos')+photosTab(t);
}
// Flights come as single legs: leg 'out' or 'back', each picked on its own. A round trip total can depend on the
// pair, so totals sit on the trip as fares['<out id>|<back id>'] = {price, est}. Older round trip options still work.
const legs=(t,leg)=>opts(t,'flight').filter(o=>o.leg==leg).sort((a,b)=>(a.depart||'').localeCompare(b.depart||''));
const fare=(t,a,b)=>a&&b&&t.fares?.[a.id+'|'+b.id]||null;
const hm=s=>clock((s||'').slice(11,16)),dayOf=s=>short((s||'').slice(0,10));
const usd0=n=>usd(n).replace('.00','');
const legText=o=>`${hm(o.depart)} – ${hm(o.arrive)}${(o.arrive||'').slice(0,10)>(o.depart||'').slice(0,10)?', next day':''}`;
// Which sections are open. Until one is tapped, the first choice still to make is open and the rest are closed.
const folds={};
const fold=(key,open,title,sum,body,cls='')=>`<details class="fold ${cls}" data-fold="${esc(key)}" ${folds[key]??open?'open':''}><summary><span><b>${title}</b>${sum?`<small>${sum}</small>`:''}</span>${icon('M6 9l6 6 6-6')}</summary><div>${body}</div></details>`;
const optRow=(o,on,main,sub,price)=>{const u=https(o.url);if(!o.leg)return`<div class="orow big ${on?'on':''}"><button data-pick="${esc(o.id)}" aria-pressed="${on}"><i></i><span><b>${main}</b></span>${price?`<span class="amt">${price}</span>`:''}${sub?`<small>${sub}</small>`:''}</button><div class="under">${u?`<a href="${esc(u)}" target="_blank" rel="noopener" aria-label="View ${esc(o.title)}">View</a>`:''}<button class="del" data-delopt="${esc(o.id)}" aria-label="Delete ${esc(o.title)}">Delete</button></div></div>`;return`<div class="orow ${on?'on':''}"><button data-pick="${esc(o.id)}" aria-pressed="${on}"><i></i><span><b>${main}</b>${sub?`<small>${sub}</small>`:''}</span>${price?`<span class="amt">${price}</span>`:''}</button>${u&&!o.leg?`<a href="${esc(u)}" target="_blank" rel="noopener" aria-label="View ${esc(o.title)}">View</a>`:''}<button class="del" data-delopt="${esc(o.id)}" aria-label="Delete ${esc(o.title)}">${icon('M6 6l12 12M18 6L6 18')}</button></div>`};
function flightLegs(t){
  const out=pickOne(t,'flightOut'),back=pickOne(t,'flightBack'),f=fare(t,out,back),est=x=>x?usd0(num(x.price))+(x.est?' est.':''):'Not checked';
  const low=o=>{const a=legs(t,'back').map(b=>fare(t,o,b)).filter(x=>x?.price!=null).sort((x,y)=>x.price-y.price)[0];return a?'from '+usd0(num(a.price)):''};
  const list=(leg,p,other)=>`<div class="olist">${legs(t,leg).map(o=>optRow(o,p?.id==o.id,esc(legText(o)),esc([o.title,o.detail].filter(Boolean).join(', ')),leg=='out'?(back?est(fare(t,o,back)):low(o)):other?est(fare(t,other,o)):'')).join('')||'<p class="m">No flights yet.</p>'}</div>`;
  const part=(leg,name,p,other)=>{const any=p||legs(t,leg)[0];return fold(t.id+leg,!p&&(leg=='out'||!!other),name+(any?`, ${esc(dayOf(any.depart))}`:''),p?esc(legText(p)+', '+p.title):'Choose one',list(leg,p,other),'sub')};
  const link=https((back||out||legs(t,'out')[0])?.url);
  return part('out','Departing',out,back)+part('back','Returning',back,out)+
    (out&&back?`<div class="total"><span>Round trip total${f?.est?'<small>Estimate. Check it on United before you book</small>':f?'':'<small>Not checked for this pair yet</small>'}</span><span>${f?usd(num(f.price)):'See United'}</span></div>`:'')+
    (t.fareNote||link?`<p class="m">${esc(t.fareNote||'')} ${link?`<a class="txt" href="${esc(link)}" target="_blank" rel="noopener">See on United</a>`:''}</p>`:'');
}
// A Google Flights page with these exact flights chosen; its Continue button hands them to United. United has no public
// link of its own for that. The page address is a small protobuf message: trip type, then each flight. A leg with a stop
// needs o.segs = [{from,to,date,no}], one per flight; without it there is no link.
function flightLink(t,out,back){
  const num7=n=>{const o=[];do{o.push(n&127|(n>127?128:0));n>>=7}while(n);return o},enc=s=>[...new TextEncoder().encode(s)];
  const f=(id,v)=>typeof v=='number'?[...num7(id<<3),...num7(v)]:(b=>[...num7(id<<3|2),...num7(b.length),...b])(typeof v=='string'?enc(v):v);
  const leg=(o,a,b)=>{const m=/^([A-Z0-9]{2}) ?(\d{1,4})$/,d=(o.depart||'').slice(0,10),segs=o.segs||(m.test(o.title)&&/^nonstop/i.test(o.detail||'')?[{from:a,to:b,date:d,no:o.title}]:[]);
    if(!d||!segs.length||segs.some(s=>!m.test(s.no)||!/^[A-Z]{3}$/.test(s.from)||!/^[A-Z]{3}$/.test(s.to)))return null;
    return f(3,[...f(2,d),...segs.flatMap(s=>{const[,al,no]=m.exec(s.no);return f(4,[...f(1,s.from),...f(2,s.date),...f(3,s.to),...f(5,al),...f(6,no)])}),...f(13,[...f(1,1),...f(2,segs[0].from)]),...f(14,[...f(1,1),...f(2,segs.at(-1).to)])])};
  const a=leg(out,t.from||'IAD',t.to||''),b=leg(back,t.to||'',t.from||'IAD');if(!a||!b)return'';
  const bytes=[...f(1,28),...f(2,2),...a,...b,...f(8,1),...f(9,1),...f(14,1),...f(16,[8,...Array(9).fill(255),1]),...f(19,1)];
  return'https://www.google.com/travel/flights/booking?tfs='+btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')+'&hl=en&curr=USD';
}
function carPlan(t){
  const c=t.carPlan;if(!c)return'';const w=s=>s?esc(dayOf(s)+', '+hm(s)):'Not set';
  return`<div class="plan">${c.place?`<p><b>${esc(c.place)}</b></p>`:''}<p><small>Pick up</small>${w(c.pick)}</p><p><small>Return</small>${w(c.drop)}</p>${c.note?`<p class="m">${esc(c.note)}</p>`:''}</div>`;
}
// Booking a picked car or hotel. The button saves trips.byClaude[kind] = {opt, total, at}, a request with what was on
// screen. Claude asks for the yes to pay in the chat right away, then books in Chrome on the user's desktop. trips.confirm[kind]
// = {total, terms, at} shows that the question is waiting there.
const bookAsked=(t,k)=>t.byClaude?.[k]&&t.byClaude[k].opt==t.picks?.[k]?t.byClaude[k]:null;
function bookIt(t,k,p){
  const w=k=='car'?'car':'hotel',a=bookAsked(t,k),c=a&&t.confirm?.[k];
  const stop=`<button class="txt" data-stopbook="${k}">Stop this booking</button>`;
  if(c)return`<div class="plan"><p><b>Tap yes in the chat to pay${c.total!=null?' '+usd(num(c.total)):''}</b></p>${c.terms?`<p class="m">${esc(c.terms)}</p>`:''}</div>${stop}`;
  if(a)return`<p><b>Sent to Claude, ${esc(at(a.at))}</b></p><p class="m">Claude picks this up ${later}.</p>${stop}`;
  const terms=[p.priceNote,p.terms].filter(Boolean).join('. ');
  return`<div class="total"><span>Total${terms?`<small>${esc(terms)}</small>`:''}</span><span>${p.price!=null?usd(num(p.price)):'Not known'}</span></div><button class="btn wide" data-book="${k}">Send this ${w} to Claude to book</button>`+
    (t.relook?.kinds?.includes(k)?`<p class="m">Claude gets new prices ${later}.</p>`:`<button class="txt" data-relook="${k}">Get new prices</button>`);
}
// An overnight trip where the user said no hotel was needed: they book it themselves.
const ownHotel=t=>gap(t.start,t.end)>0&&!needs(t).includes('hotel')&&!books(t,'hotel').length;
const perDiemRow=t=>{const n=perDiemNights(t);return n?`<label class="row dm"><span><b>Per diem hotel</b><small>${!t.hotelPerDiem?'Puts the GSA lodging rate on the report':!perDiemHotel(t)?'Your hotel expense is higher, so it is on the report instead':t.lodging?`${usd(cents(t.lodging*n))} on the report: ${plural(n,'night')} at ${usd(t.lodging)}`:'Goes on the report once the GSA lodging rate is filled in'}</small></span><input type="checkbox" role="switch" class="sw" data-perdiem ${t.hotelPerDiem?'checked':''}></label>`:''};
const hotelBlock=t=>said(t,'hotel')?fold(t.id+'hotel',true,'Hotel',said(t,'hotel').note?'Confirmation not found':'Looking for the confirmation',lookup(t,'hotel'),'sec'):fold(t.id+'hotel',false,'Hotel',t.hotelPerDiem?'Per diem, you are booking this yourself':t.checks?.hotel?'Marked as done on the checklist':'You are booking this yourself',`${perDiemRow(t)}<p>Claude can find hotels near the customer and book the one you choose.</p><button class="btn wide" data-findhotel>Find hotels for me</button><button class="chkb" data-booked="hotel">I booked it</button><div class="ends"><button class="txt" data-form="booking" data-kind="hotel">Add a booking yourself</button></div>`,(t.checks?.hotel?'ok ':'')+'sec');
// "I booked it" saves trips.booked[kind] = {at}. Claude finds the confirmation email, adds the booking and clears this,
// or leaves a note here when nothing matches.
const said=(t,k)=>!books(t,k).length&&t.booked?.[k]||null;
const lookup=(t,k)=>{const x=said(t,k);
  return(x.note?`<p><b>No matching confirmation yet</b></p><p>${esc(x.note)}</p><button class="chkb" data-booked="${k}">Look again</button>`:`<p><b>Claude is looking for the confirmation email</b></p><p class="m">You said this was booked ${esc(at(x.at))}. Claude checks your email ${soon()}, and fills in the booking.</p>`)+
    `<div class="ends"><button class="txt" data-form="booking" data-kind="${k}">Enter it yourself</button><button class="txt" data-unbooked="${k}">Not booked yet</button></div>`};
function kindBlock(t,k,first){
  const bs=books(t,k),os=opts(t,k),p=picked(t,k),split=k=='flight'&&os.some(o=>o.leg);let h='',sum;
  for(const b of bs)h+=`<div class="bk"><div class="head"><h3>${esc(b.title)}</h3><span class="amt">${usd(b.total)}</span></div>${b.detail?`<p>${esc(b.detail)}</p>`:''}<p>Booked${b.emailed?'. Confirmed by email':''}</p>${b.conf?`<button class="chkb conf" data-copyconf="${esc(b.conf)}" aria-label="Copy confirmation ${esc(b.conf)}">${esc(b.conf)}${icon('M9 9h11v11H9zM5 15H4V4h11v1')}</button>`:''}${b.cancel?`<p class="m">${esc(b.cancel)}</p>`:''}<button class="txt" data-form="booking" data-id="${esc(b.id)}">Edit booking</button></div>`;
  if(said(t,k))return fold(t.id+k,true,KINDS[k],said(t,k).note?'Confirmation not found':'Looking for the confirmation',lookup(t,k),'sec');
  if(bs.length)sum=`Booked, ${usd(bs.reduce((n,b)=>n+(num(b.total)||0),0))}`;
  else if(!os.length){
    const r=t.relook?.kinds?.includes(k)&&t.relook;sum=r?'New options coming':'No options yet';
    h=`<p>${r?(r.why=='dates'?'The trip dates changed, so the old options were cleared. ':'')+`Claude looks up new ones ${later}.`:esc(claudeLine())}</p>${r?'':`<button class="chkb" data-relook="${k}">Look up options</button>`}`}
  else{
    const half=split&&!p&&(pickOne(t,'flightOut')||pickOne(t,'flightBack'));
    sum=p?esc(p.title)+(p.price!=null?', '+usd(num(p.price))+(p.est?' est.':''):''):half?`Choose the ${pickOne(t,'flightOut')?'returning':'departing'} flight`:k=='flight'?'Choose your flights':`Choose from ${os.length}`;
    if(split)h=flightLegs(t);
    else h=(k=='car'?carPlan(t):'')+`<div class="olist">${os.map(o=>optRow(o,p?.id==o.id,esc(o.title),esc([o.detail,o.priceNote].filter(Boolean).map(x=>x.replace(/\.\s*$/,'')).join('. ')),usd(num(o.price)))).join('')}</div>`;
    if(p)h+=k=='flight'?(u=>`<p>${u?'This opens Google Flights with your flights chosen. Tap Continue next to United and pay there. ':''}United does not allow Claude to book, so you book this one. Take regular Economy, not Basic, use the United Explorer card for the free checked bag, and pick window seats.</p>${u?`<a class="btn wide" href="${esc(u)}" target="_blank" rel="noopener">Book with United</a>`:''}<button class="chkb" data-booked="flight">I booked it</button><p class="m">Then Claude finds the confirmation in your email and fills in the booking.</p>`)(split?flightLink(t,pickOne(t,'flightOut'),pickOne(t,'flightBack')):'')
      :bookIt(t,k,p);
  }
  if(k=='hotel'&&!bs.length)h=perDiemRow(t)+h;
  return fold(t.id+k,first,KINDS[k],sum,h+`<div class="ends"><button class="txt" data-form="booking" data-kind="${k}">${bs.length?'Add another booking':'Add a booking yourself'}</button>${!bs.length&&os.length?`<button class="txt" data-delall="${k}">Delete all options</button>`:''}</div>`,(bs.length||p?'ok ':'')+'sec');
}
const bookingsTab=t=>{const ks=needs(t),open=ks.filter(k=>!books(t,k).length),first=open.filter(k=>!said(t,k)).find(k=>opts(t,k).length&&!picked(t,k))||open.find(k=>!said(t,k)&&picked(t,k)&&!bookAsked(t,k)),all=ks.concat(!ks.includes('hotel')&&books(t,'hotel').length?['hotel']:[]);
  return all.length||ownHotel(t)?`<div class="folds">${all.map(k=>kindBlock(t,k,k==first)).join('')}${ownHotel(t)?hotelBlock(t):''}</div>`:'<div class="empty"><p>This trip needs no flight, hotel or car. Change that with Edit trip.</p></div>'};
const daysTab=t=>st('Each day')+(assumedNote(t)?`<p class="asm">Work days are ${assumedNote(t).toLowerCase()}. <button class="txt" data-form="trip" data-id="${esc(t.id)}">Change</button></p>`:'')+`<div class="sec">${tripDays(t).map(d=>{const late=d.work&&d.date<=today()&&!noted(d);
  const hrs=[d.svc&&`${d.svc} h service`,d.trv&&`${cents(d.trv)} h travel`].filter(Boolean).join(', ');
  return`<button class="row" data-form="day" data-date="${d.date}"><span><b>${esc(short(d.date))}${d.title?': '+esc(d.title):''}</b><small>${DAYK[d.kind]}${hrs?', '+hrs:''}</small></span><small class="${late||unsent()[t.id+'_'+d.date]?'warn':''}">${unsent()[t.id+'_'+d.date]?'Not sent yet':noted(d)?'Notes saved':late?'Needs notes':d.work?'No notes yet':''}</small></button>`}).join('')}</div><p class="m">Tap a day to enter hours and notes. Your keyboard's microphone button works in every notes box.</p>`;
// The work computer creates the Draft in Kinesys, only after a confirmation here, and copies photos to the server by itself.
const pc=()=>data.settings.workpc,pcLine=()=>Date.now()-new Date(pc().lastSeen)>9e5?`Your work computer was last online ${at(pc().lastSeen)}. This runs when it is back.`:pc().signedIn===false?'Your work computer needs you to sign in to Kinesys again.':'Your work computer does this, usually within a few minutes.';
const box=(title,line,more='')=>`<div class="sec p step"><b>${title}</b>${line?`<p class="m">${line}</p>`:''}${more}</div>`;
function srBox(t){
  if(srNo(t))return box('Service report '+esc(srNo(t)),t.sr?.done?esc(t.sr.status)+' in Kinesys.':data.reports[t.id]?.kinesys?'':'It is a Draft in Kinesys. Claude fills it in after you approve the report here.');
  if(!pc())return'';
  // Kinesys is read only unless the work computer says it may create reports.
  if(!pc().create)return box('No service report yet','Once its Draft is in Kinesys, this trip links to it by itself and moves to Active.');
  if(t.srError)return box('The service report was not started',esc(t.srError),'<button class="btn b2 wide" data-srask>Try again</button>');
  if(t.srAsk)return box('Starting the service report',esc(pcLine()),'<button class="txt" data-srstop>Stop</button>');
  return box('No service report yet','This creates a Draft in Kinesys, so the report gets its number.',`<button class="btn b2 wide" data-srask>${armed=='sr'?'Tap again to create the Draft':'Start service report'}</button>`);
}
function serverBox(t,saved){
  if(!pc()||!saved.length||t.cancelled&&!t.sr?.no)return'';
  const left=saved.filter(p=>!p.onServer),out=saved.filter(p=>p.gone&&!p.readd),again=saved.filter(p=>p.gone&&p.readd);
  if(!left.length&&again.length)return box(`Putting ${plural(again.length,'photo')} back in the desktop folder`,esc(pcLine()));
  if(!left.length&&out.length)return box(`${out.length} of ${plural(saved.length,'photo')} removed from the desktop folder`,'Marked with a crossed-out folder above. The copy on the server was not touched.',`<button class="btn b2 wide" data-readd="all">Put ${out.length>1?'them':'it'} back</button>`);
  if(!left.length)return box(`${saved.length>1?`All ${saved.length} photos are`:'The photo is'} on the server`,`In the folder ${esc(t.sr?.no||'')}, there and on your work computer's desktop.`);
  if(!t.sr?.no)return box('Not on the server yet','Photos copy there by themselves once this trip has a service report, because the folder is named after it.');
  if(t.photoError)return box('The photos were not all copied',esc(t.photoError),'<button class="btn b2 wide" data-sendserver>Try again</button>');
  return t.cancelled?'':box(`Copying ${plural(left.length,'photo')} to the server`,esc(pcLine()));
}
// The report as it is in Kinesys. It is only read there, never changed.
function erpReport(e){
  const hours=e.lines.filter(l=>l.from),cost=e.lines.filter(l=>!l.from),row=(l,v)=>`<div class="row"><span><b>${esc(l.desc||l.type)}</b><small>${esc([short(l.date),l.vendor,l.from&&`${clock(l.from)} to ${clock(l.to)}`].filter(Boolean).join(', '))}</small></span><span class="amt">${v}</span></div>`;
  return st('Expenses')+`<div class="sec">${cost.length?cost.map(l=>row(l,l.amount==null?'':usd(l.amount))).join(''):'<div class="row">No expenses on this report.</div>'}${e.total==null?'':`<div class="total"><span>Report total</span><span>${usd(e.total)}</span></div>`}</div>`+
    (hours.length?st('Hours')+`<div class="sec">${hours.map(l=>row(l,l.hours?l.hours+' h':'')).join('')}</div>`:'')+(e.notes?st('Notes')+`<div class="sec p"><p class="notes">${esc(e.notes)}</p></div>`:'');
}
function reportTab(t){
  const r=report(t),rep=data.reports[t.id],same=rep?.body===frozen(t,r),over=today()>=t.end;
  if(t.sr?.done&&rep?.erp)return srBox(t)+erpReport(rep.erp);
  let h='';
  if(rep?.kinesys)h+=`<div class="sec p" style="margin-top:14px"><h3>${rep.submitted?'Submitted':'Filed as a draft'} in Kinesys as ${esc(rep.kinesys)}</h3>${rep.submitted||t.completed?'':'<p style="margin-top:6px">Submit it in Kinesys, then mark this trip done.</p><button class="btn wide" data-complete>I submitted it</button>'}</div>`;
  else if(rep?.body)h+=`<div class="sec p" style="margin-top:14px"><h3>${same?'You approved this report':'This changed after you approved it'}</h3><p style="margin-top:6px">${same?'Claude files the approved version in Kinesys as a draft, from your PC. '+esc(claudeLine()):'Approve it again so Claude files the current version.'}</p></div>`;
  if(!rep?.kinesys)h+=srBox(t);
  const row=l=>`<button class="row" ${l.edit?`data-form="${l.edit[0]}" data-id="${esc(l.edit[1])}"`:`data-form="day" data-date="${l.day}"`}><span><b>${esc(l.desc)}</b><small>${esc([short(l.date),l.code,l.vendor].filter(Boolean).join(', '))}</small>${l.note?`<small>${esc(l.note)}</small>`:''}${l.perDiem||l.receipt?'':'<small class="warn">Receipt missing</small>'}</span><span class="amt">${usd(l.amount)}</span></button>`;
  const meals=r.exp.filter(l=>l.code=='T5'),rest=r.exp.filter(l=>l.code!='T5'),part=meals.filter(l=>l.amount<cents(t.mie)).length;
  if(!rep?.kinesys&&!t.sr?.done){h+=st(over?'Approve':'Before you can approve')+`<div class="sec p">`+(r.fix.length?`<p>Still missing. Tap one to fill it in.</p><div class="fixes">${r.fix.map(m=>`<div class="fix"><button class="row" ${m.at}><span><b>${esc(m.text)}</b>${m.sub?`<small>${esc(m.sub)}</small>`:''}</span>${m.got?'':icon('M9 6l6 6-6 6')}</button>${m.got?`<button class="chkb" data-got="${esc(m.got)}" aria-label="I have the receipt for ${esc(m.text)}">I have it</button>`:''}</div>`).join('')}</div>`:'<p>Nothing is missing.</p>');
    if(!over)h+=`<p class="m" style="margin-top:10px">Opens ${esc(short(t.end))}, your last day.</p>`;
    else if(!same)h+=`<button class="btn wide" data-approve>${armed=='approve'?'Tap again to approve':r.fix.length?`Approve with ${plural(r.fix.length,'item')} missing`:'Approve report'}</button>`;
    h+='</div>'}
  h+=st('Expenses','<button class="txt" data-form="expense">Add expense</button>')+`<div class="sec">${rest.map(row).join('')}`+
  (meals.length?`<details class="meals" data-fold="${esc(t.id)}meals" ${folds[t.id+'meals']?'open':''}><summary class="row"><span><b>Per diem meals, ${plural(meals.length,'day')}</b><small>${part?`${meals.length-part} full, ${part} at 75%`:'All at the full GSA rate'}</small></span><span class="amt">${usd(meals.reduce((n,l)=>n+l.amount,0))}</span>${icon('M6 9l6 6 6-6')}</summary>${meals.map(row).join('')}</details>`:'')+
  (r.exp.length?'':'<div class="row">Booked travel, per diem meals and per diem hotels appear here on their own.</div>')+
  `<div class="total"><span>Expense total</span><span>${usd(r.total)}</span></div></div>`+
  st('Hours')+`<div class="sec">${r.time.length?r.time.map(l=>`<div class="row"><span><b>${esc(l.desc)}</b><small>${esc(short(l.date))}, ${clock(l.from)} to ${clock(l.to)}</small></span><span class="amt">${l.hours} h</span></div>`).join(''):'<div class="row">No hours entered yet. Add them on the Days tab.</div>'}</div>${r.time.length?'<p class="m">Kinesys works out overtime and labor charges.</p>':''}`+
  st('Notes',r.notes?'<button class="txt" data-copy>Copy notes</button>':'')+`<div class="sec p"><p class="notes">${r.notes?esc(r.notes):'Notes from each day are put together here.'}</p></div>`;
  return h;
}
/* ---------- Photos. The files are in a private bucket; data.photos holds one row for each. A new photo waits on this
   phone until it is uploaded, so adding one works without a signal. ---------- */
const BUCKET='trip-photos',pics=t=>[...list('photos',t.id),...waiting.filter(p=>p.tripId==t.id&&!data.photos[p.id])].sort((a,b)=>(a.date+a.time+a.id).localeCompare(b.date+b.time+b.id));
let waiting=[],uploading=false,stuck='',shown='',readying=0;const links={};
const pdb=()=>pdb.p??=new Promise((ok,no)=>{const r=indexedDB.open('wt-photos',1);r.onupgradeneeded=()=>r.result.createObjectStore('q',{keyPath:'id'});r.onsuccess=()=>ok(r.result);r.onerror=()=>{pdb.p=null;no(r.error)}});
const queue=async(mode,fn)=>{const d=await pdb();return new Promise((ok,no)=>{const t=d.transaction('q',mode),r=fn(t.objectStore('q'));t.oncomplete=()=>ok(r.result);t.onerror=t.onabort=()=>no(t.error||r.error)})};
const wait=({blob,thumb,...p})=>({...p,url:URL.createObjectURL(thumb)});
async function loadWaiting(){for(const p of waiting)URL.revokeObjectURL(p.url);waiting=(await queue('readonly',s=>s.getAll())).map(wait);render()}
const dropWaiting=()=>{for(const p of waiting)URL.revokeObjectURL(p.url);waiting=[];stuck='';for(const k in links)delete links[k];return queue('readwrite',s=>s.clear()).catch(()=>{})};
// The time a photo was taken is in the camera's own data (EXIF). Without it, the file's date is used.
async function takenAt(f){
  try{
    const v=new DataView(await f.slice(0,262144).arrayBuffer());
    if(v.getUint16(0)==0xffd8)for(let i=2;i+10<v.byteLength;){
      const m=v.getUint16(i),n=v.getUint16(i+2);
      if(m==0xffe1&&v.getUint32(i+4)==0x45786966){
        const b=i+10,le=v.getUint16(b)==0x4949,u2=o=>v.getUint16(b+o,le),u4=o=>v.getUint32(b+o,le);
        const find=(d,tag)=>{for(let k=0,c=u2(d);k<c;k++){const o=d+2+k*12;if(u2(o)==tag)return u4(o+8)}};
        const sub=find(u4(4),0x8769),at=sub&&find(sub,0x9003);
        if(at){const s=String.fromCharCode(...new Uint8Array(v.buffer,b+at,19)).match(/^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/);if(s&&+s[1]>2000)return{date:`${s[1]}-${s[2]}-${s[3]}`,time:s[4]+s[5]+s[6]}}
        break;
      }
      if((m&0xff00)!=0xff00||m==0xffda)break;i+=2+n;
    }
  }catch{}
  const d=new Date(f.lastModified||Date.now());return{date:iso(d),time:[d.getHours(),d.getMinutes(),d.getSeconds()].map(x=>String(x).padStart(2,'0')).join('')};
}
// Saved as JPEG, at most 3000 pixels long: enough to read a nameplate. The location the camera stored is left out.
async function shrink(img,long,q){
  const k=Math.min(1,long/Math.max(img.naturalWidth,img.naturalHeight)),c=document.createElement('canvas');c.width=Math.round(img.naturalWidth*k);c.height=Math.round(img.naturalHeight*k);
  const x=c.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,c.width,c.height);x.drawImage(img,0,0,c.width,c.height);
  const b=await new Promise(r=>c.toBlob(r,'image/jpeg',q)),out={b,w:c.width,h:c.height};c.width=c.height=0;if(!b)throw Error('no picture');return out;
}
async function addPhotos(files,t){
  let bad=0;readying=files.length;stuck='';render();
  for(const f of files){
    const url=URL.createObjectURL(f);
    try{
      const img=new Image();img.src=url;await img.decode();
      const at=await takenAt(f),big=await shrink(img,3000,.85),small=await shrink(img,400,.7);
      const p={id:store.id(),tripId:t.id,...at,w:big.w,h:big.h,size:big.b.size,blob:big.b,thumb:small.b};
      await queue('readwrite',s=>s.put(p));waiting.push(wait(p));
    }catch{bad++}
    URL.revokeObjectURL(url);readying--;render();sendPhotos();
  }
  if(bad)toast(`${plural(bad,'photo')} could not be added. Check the space left on this phone and try again.`);
}
async function files(path,o={},again){
  if(!session)throw{code:'signed_out'};if(Date.now()>session.until)await renew();
  let r;try{r=await fetch(API+'/storage/v1/object/'+path,{...o,headers:{apikey:KEY,Authorization:'Bearer '+session.token,...o.headers}})}catch{throw{code:'offline'}}
  if(r.ok)return r;const j=await r.json().catch(()=>null);
  if(!again&&(r.status==401||/jwt|exp/i.test(j?.message||''))){await renew();return files(path,o,true)}
  throw{code:r.status>=500?'server':String(j?.statusCode||r.status),status:r.status};
}
const post=(path,b)=>files(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)});
const put=(path,b)=>files(`${BUCKET}/${path}`,{method:'POST',headers:{'Content-Type':'image/jpeg','cache-control':'max-age=31536000'},body:b}).catch(e=>{if(e.code!='409')throw e}); // 409: an earlier try did arrive
async function sendPhotos(){
  if(uploading||state!='ready'||!session)return;uploading=true;let n=0;
  try{
    for(let p;p=waiting.find(p=>data.trips[p.tripId]);){
      const x=await queue('readonly',s=>s.get(p.id)),path=p.tripId+'/'+p.id;
      if(x){await put(path+'.jpg',x.blob);await put(path+'.t.jpg',x.thumb);
        const{blob,thumb,id,...row}=x;(links[id]??={}).t??=p.url;await store.save('photos',id,{...row,addedAt:new Date().toISOString()});await queue('readwrite',s=>s.delete(id))}
      waiting=waiting.filter(w=>w.id!=p.id);stuck='';n++;render();
    }
  }catch(e){stuck=['offline','server'].includes(e?.code)?'They upload by themselves when you have a signal and the app is open.':'The upload was refused. Tell Claude in your project.'}
  finally{uploading=false;render()}
}
// Links to the small pictures work for an hour and are asked for in one go.
let asking=false;
async function askLinks(t){
  const need=list('photos',t.id).filter(p=>!links[p.id]?.t||links[p.id].until<Date.now());if(asking||!need.length)return;asking=true;
  try{const r=await(await post('sign/'+BUCKET,{expiresIn:3600,paths:need.map(p=>`${t.id}/${p.id}.t.jpg`)})).json();
    r.forEach((x,i)=>{if(x.signedURL)links[need[i].id]={...links[need[i].id],t:API+'/storage/v1'+x.signedURL,until:Date.now()+3300000}});asking=false;render()}catch{setTimeout(()=>asking=false,5000)}
}
const taken=p=>`${short(p.date)}, ${clock(p.time.slice(0,2)+':'+p.time.slice(2,4))}`;
const GONE='M4 7h5l2 2h9v10H4zM3 3l18 18';
function photosTab(t){
  const all=pics(t),w=waiting.filter(p=>p.tripId==t.id).length,saved=all.length-w,mb=all.reduce((n,p)=>n+(p.size||0),0)/1048576,days=[...new Set(all.map(p=>p.date))];
  setTimeout(()=>askLinks(t));
  return`<label class="btn wide pick2">Add photos<input type="file" accept="image/*" multiple data-photos></label>`+
    (readying?`<p class="m mid2">Getting ${plural(readying,'photo')} ready…</p>`:w?`<div class="sec p wait"><b>${uploading?`Uploading, ${w} to go`:`${plural(w,'photo')} not uploaded yet`}</b><p class="m">${uploading?'Keep the app open until this is done.':stuck||'They upload when the app is open and has a signal.'}</p>${uploading?'':'<button class="chkb" data-sendpics>Try now</button>'}</div>`:'')+
    (all.length?days.map(d=>st(esc(short(d)))+`<div class="pics">${all.filter(p=>p.date==d).map(p=>{const u=p.url||links[p.id]?.t;return`<button data-pic="${esc(p.id)}" aria-label="Photo, ${esc(taken(p))}${p.gone?', removed from the desktop folder':''}">${u?`<img src="${esc(u)}" alt="" loading="lazy">`:''}${p.url?`<i>${icon('M12 19V6M6 12l6-6 6 6')}</i>`:p.gone?`<i>${icon(GONE)}</i>`:''}</button>`}).join('')}</div>`).join('')+
      serverBox(t,list('photos',t.id))+(saved?`<button class="btn b2 wide" data-zip>Download all ${saved>1?saved:''}</button>`:'')+`<p class="m mid2">${plural(all.length,'photo')}, ${mb<10?mb.toFixed(1):Math.round(mb)} MB</p>`
      :'<div class="empty"><p>Photos you add are private and stay with this trip. They are sorted by the day they were taken.</p></div>');
}
const pdlg=document.createElement('dialog');pdlg.id='pic';document.body.append(pdlg);pdlg.addEventListener('close',()=>{shown='';if(pdlg.big)URL.revokeObjectURL(pdlg.big);pdlg.big='';pdlg.innerHTML=''});
async function showPic(id){
  const t=cur,all=pics(t),i=all.findIndex(p=>p.id==id),p=all[i];if(!p)return pdlg.close();shown=id;armed='';
  const step=(k,l,d)=>all[k]?`<button class="chkb" data-pic="${esc(all[k].id)}" aria-label="${l}">${icon(d)}</button>`:'<span></span>';
  pdlg.innerHTML=`<div class="top"><b>${esc(taken(p))}</b><button class="txt" data-picclose>Close</button></div><div class="big"><img src="${esc(p.url||links[id]?.t||'')}" alt="Photo, ${esc(taken(p))}"></div><div class="bar">${step(i-1,'Earlier photo','M15 6l-6 6 6 6')}<button class="txt warn" data-picdel="${esc(id)}">Delete photo</button>${step(i+1,'Later photo','M9 6l6 6-6 6')}</div><p class="m say" role="status"></p>${p.gone?`<div class="back"><p class="m">${p.readd?'Going back to the desktop folder.':'Removed from the desktop folder.'}</p>${p.readd?'':`<button class="btn b2 wide" data-readd="${esc(id)}">Put it back</button>`}</div>`:''}`;
  if(!pdlg.open)pdlg.showModal();
  try{const b=p.url?(await queue('readonly',s=>s.get(id)))?.blob:await(await files(`authenticated/${BUCKET}/${t.id}/${id}.jpg`)).blob();
    if(!b||shown!=id)return;if(pdlg.big)URL.revokeObjectURL(pdlg.big);pdlg.big=URL.createObjectURL(b);pdlg.querySelector('img').src=pdlg.big}catch{if(shown==id)toast('The full picture needs a signal.')}
}
async function deletePic(id){
  const t=cur,all=pics(t),there=data.photos[id]?.onServer,i=all.findIndex(p=>p.id==id),near=(all[i+1]||all[i-1])?.id;
  if(waiting.some(p=>p.id==id)){if(uploading){toast('Wait until the upload is done.');return}await queue('readwrite',s=>s.delete(id));waiting=waiting.filter(p=>p.id!=id)}
  if(data.photos[id]){await files(BUCKET,{method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify({prefixes:[`${t.id}/${id}.jpg`,`${t.id}/${id}.t.jpg`]})});await store.hide('photos',id)}
  last='';render();near?showPic(near):pdlg.close();toast(there?'Deleted here. The copy on the server stays.':'Photo deleted');
}
// One zip file with a folder for the trip. Names start with the date and time, so they sort in order.
const crcs=Uint32Array.from({length:256},(_,n)=>{for(let k=0;k<8;k++)n=n&1?0xedb88320^n>>>1:n>>>1;return n});
const crc=a=>{let c=~0;for(let i=0;i<a.length;i++)c=crcs[(c^a[i])&255]^c>>>8;return~c>>>0};
function zipper(){
  const parts=[],dir=[];let at=0,n=0,size=0;
  return{async add(name,date,time,blob){
      const nm=new TextEncoder().encode(name),c=crc(new Uint8Array(await blob.arrayBuffer())),[Y,M,D]=date.split('-').map(Number);
      const h=new DataView(new ArrayBuffer(26));[20,0x800,0,+time.slice(0,2)<<11|+time.slice(2,4)<<5|+time.slice(4,6)>>1,Y-1980<<9|M<<5|D].forEach((v,i)=>h.setUint16(i*2,v,true));
      h.setUint32(10,c,true);h.setUint32(14,blob.size,true);h.setUint32(18,blob.size,true);h.setUint16(22,nm.length,true);
      parts.push(new Uint8Array([80,75,3,4]),h.buffer,nm,blob);
      const e=new DataView(new ArrayBuffer(14));e.setUint32(10,at,true);dir.push(new Uint8Array([80,75,1,2,20,0]),h.buffer,e.buffer,nm);
      at+=30+nm.length+blob.size;size+=46+nm.length;n++},
    done(){const e=new DataView(new ArrayBuffer(22));e.setUint32(0,0x06054b50,true);e.setUint16(8,n,true);e.setUint16(10,n,true);e.setUint32(12,size,true);e.setUint32(16,at,true);return new Blob([...parts,...dir,e.buffer],{type:'application/zip'})}};
}
async function downloadAll(t,b){
  const all=list('photos',t.id).sort((a,b)=>(a.date+a.time+a.id).localeCompare(b.date+b.time+b.id)),z=zipper(),dir=`${t.customer} ${t.start}`.replace(/[^\w ,&()-]+/g,' ').replace(/\s+/g,' ').trim();let i=0;
  for(const p of all){b.textContent=`Getting ${++i} of ${all.length}…`;await z.add(`${dir}/${p.date} ${p.time} ${String(i).padStart(3,'0')}.jpg`,p.date,p.time,await(await files(`authenticated/${BUCKET}/${t.id}/${p.id}.jpg`)).blob())}
  const a=document.createElement('a'),u=URL.createObjectURL(z.done());a.href=u;a.download=dir+' photos.zip';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),60000);
}
document.addEventListener('change',e=>{if(!('photos'in(e.target.dataset||{})))return;const f=[...e.target.files],t=cur;e.target.value='';e.target.blur();if(f.length&&t)addPhotos(f,t)});
const DT={trip:['Trip',tripTab],bookings:['Bookings',bookingsTab],days:['Days',daysTab],photos:['Photos',photosTab],report:['Report',reportTab]};
function tripView(t,dt){
  if(t.cancelled)return cancelledView(t);
  // A finished trip read from Kinesys has only its report and photos.
  const tabs=t.source=='erp'?{report:DT.report,photos:DT.photos}:DT;if(!tabs[dt])dt='report';
  const n=next(t),w=waits(t);
  return`<div class="dt"><div><p class="m">${esc(route(t))}, ${esc(span(t))}</p>${w.length?'':`<p class="now">${esc(n.text)}</p>`}</div></div>${w.length?`<div class="sec waits">${w.map(x=>`<button class="row" ${x.jump?`data-jump="${x.jump}"`:x.tab==dt?`data-jump="${x.tab}"`:`data-go="t-${esc(t.id)}-${x.tab}"`}><b>${esc(x.text)}</b>${icon('M9 6l6 6-6 6')}</button>`).join('')}</div>`:''}<nav class="dtabs">${Object.entries(tabs).map(([k,[l]])=>`<a href="#t-${esc(t.id)}-${k}" ${k==dt?'aria-current="page"':''}>${l}${k!=dt&&w.some(x=>x.tab==k)?'<i></i>':''}</a>`).join('')}</nav>${DT[dt][1](t)}`;
}
/* ---------- Contacts, laid out like the Kinesys phone app: companies with their people inside ---------- */
let people=null,fresh=false,peeked=false,cstate='',cquery='',climit=60;const opened=new Set();
async function loadContacts(){
  if(cstate=='loading')return;cstate='loading';const kept=!people&&mem('wt:contacts');if(kept)merge(kept);if(location.hash=='#contacts')last='';render();
  try{const all=[];let after='',rows;
    do{rows=await store.contacts(after);all.push(...rows);after=rows.at(-1)?.id}while(rows.length==300);
    const got=all.map(r=>({...r.data,id:r.id}));merge(got);cstate='';fresh=true;mem('wt:contacts',got);
    const el=document.activeElement;if(form&&el?.dataset.sug)suggest(el);
  }catch(e){cstate=explain(e)}
  if(location.hash=='#contacts')last='';render();
}
// Contacts are add-only: what the user adds is kept as separate 'addition' documents, shown on top of the
// copy from Kinesys. An addition only ever fills a blank; it never replaces or removes anything.
const CF=[['title','Job title'],['phone','Office phone'],['mobile','Mobile phone'],['email','Email']];
let rawContacts=[];
function merge(all){
  rawContacts=all;const by=new Map(),adds=all.filter(x=>x.addition&&x.status!='done');
  for(const c of all)if(!c.addition)by.set(c.id,{...c,people:(c.people||[]).map(p=>({...p}))});
  const solo=[],byName=n=>[...by.values()].find(c=>!c.person&&plain(c.name)==plain(n));
  const same=(c,a)=>c.people.find(p=>a.pid?p.pid==a.pid:plain(p.name)==plain(a.name));
  for(const a of adds.filter(a=>a.addition=='person')){
    let c=by.get(a.companyId)||(a.company&&byName(a.company));
    if(!c&&a.company)by.set(a.id,c={id:a.id,name:a.company,people:[],waiting:true});
    const p={name:a.name,waiting:true};for(const[f]of CF)p[f]=a[f]||'';
    if(c)c.people.push(p);else solo.push({...p,id:a.id,person:true,people:[]});
  }
  for(const a of adds.filter(a=>a.addition=='details')){
    const c=by.get(a.companyId)||byName(a.company)||solo.find(x=>x.id==a.companyId),t=!c?null:c.person||!a.name?c:same(c,a);
    if(t)for(const[f]of CF)if(a[f]&&!t[f]){t[f]=a[f];t.waiting=true}
  }
  people=[...by.values(),...solo].sort((a,b)=>(a.name||'').localeCompare(b.name||''));
}
const plain=v=>String(v||'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
const addr=c=>[c.street,c.street2,[c.city,c.state,c.zip].filter(Boolean).join(', '),c.country].filter(Boolean).join('\n');
const tel=v=>{const m=/(?:ext\.?|extension|x|#)\s*(\d+)\s*$/i.exec(v||''),n=(m?v.slice(0,m.index):v||'').replace(/[^\d+]/g,'');return /\d{3}/.test(n)?n+(m?';ext='+m[1]:''):''};
const CI={email:'M3 5h18v14H3zM3 6l9 7 9-7',phone:'M5 3h4l2 5-3 2a16 16 0 0 0 6 6l2-3 5 2v4a2 2 0 0 1-2 2C10 21 3 14 3 5a2 2 0 0 1 2-2Z',mobile:'M7 2h10v20H7zM11 19h2',text:'M3 3h18v14H9l-6 4ZM7 8h10M7 12h7',maps:'M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0ZM15 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0'};
function ways(c){
  const r=[];if(c.email)r.push(['email','Email',c.email,'mailto:'+encodeURIComponent(c.email)]);
  if(tel(c.phone))r.push(['phone','Office',c.phone,'tel:'+tel(c.phone)]);
  if(tel(c.mobile))r.push(['mobile','Mobile',c.mobile,'tel:'+tel(c.mobile)],['text','Text',c.mobile,'sms:'+tel(c.mobile).split(';')[0]]);
  if(c.street||c.city)r.push(['maps','Address',addr(c),'https://maps.apple.com/?q='+encodeURIComponent(addr(c).replace(/\n/g,', '))]);
  return r;
}
const wayLink=(w,cls,inner,who)=>`<a class="${cls}" href="${esc(w[3])}" aria-label="${esc(w[1]+': '+who)}" ${w[0]=='maps'?'target="_blank" rel="noopener"':''}>${inner}</a>`;
const wayIcons=c=>{const w=ways(c);return w.length?`<div class="ways">${w.map(x=>wayLink(x,'way',icon(CI[x[0]]),c.name)).join('')}</div>`:''};
const waitTag=p=>p.waiting?'<small style="color:var(--link)">Not in Kinesys yet</small>':'';
const fill=(c,i,p)=>CF.some(([f])=>!p[f])?`<button class="txt" data-form="details" data-c="${esc(c)}" data-p="${i}">Add missing details</button>`:'';
function person(p,key,company){
  const[cid,pi]=key.split(':');
  const on=opened.has(key),ini=(p.name||'?').split(/\s+/).filter(Boolean).slice(0,2).map(w=>w[0]).join('').toUpperCase(),sub=[company,p.title].filter(Boolean).join(', '),w=ways(p);
  return`<article class="person"><button data-person="${esc(key)}" aria-expanded="${on}"><span class="av">${esc(ini)}</span><span class="cb"><b>${esc(p.name)}</b>${sub?`<small>${esc(sub)}</small>`:''}${waitTag(p)}</span>${icon(on?'M6 15l6-6 6 6':'M6 9l6 6 6-6')}</button>${on?`<div class="pd">${wayIcons(p)}${w.map(x=>`<div><small>${x[1]}</small>${wayLink(x,'',esc(x[2]),p.name)}</div>`).join('')||'<p class="m">No phone, email or address recorded.</p>'}${fill(cid,pi??'',p)}</div>`:''}</article>`;
}
function contactItems(){
  if(!people)return`<div class="empty"><p>${cstate=='loading'||!cstate?'Loading your contacts…':esc(cstate)}</p>${cstate&&cstate!='loading'?'<button class="btn" data-recontact style="margin-top:14px">Try again</button>':''}</div>`;
  if(!people.length)return'<div class="empty"><h2>No contacts yet</h2><p>Your Kinesys contacts will show here once the sync is set up. You can add new ones now with the plus button.</p></div>';
  const q=plain(cquery).trim(),words=q.split(/\s+/).filter(Boolean),digits=/^[\d\s()+.-]+$/.test(q)&&q.replace(/\D/g,'').length>2?q.replace(/\D/g,''):'';
  const text=c=>plain([c.name,c.title,c.email,c.phone,c.mobile,c.street,c.city,c.state,c.zip,c.roles].join(' ')),nums=c=>((c.phone||'')+' '+(c.mobile||'')).replace(/[^\d ]/g,'');
  const hit=(c,more='')=>!q||words.every(w=>(text(c)+' '+more).includes(w))||digits&&nums(c).includes(digits);
  const found=people.map(c=>c.person?hit(c)&&{c,p:[]}:(()=>{const p=c.people.filter(x=>hit(x,text(c))),own=hit(c);return own||p.length?{c,p:own?c.people:p}:null})()).filter(Boolean);
  const n=found.reduce((s,g)=>s+(g.c.person?1:Math.max(1,g.p.length)),0);
  return`<p class="m" style="margin:10px 2px">${plural(n,'contact')}</p>`+(found.slice(0,climit).map(({c,p})=>c.person?person(c,c.id,''):`<article class="co"><div class="head"><div><h3>${esc(c.name)}</h3>${c.city||c.state?`<p class="m">${esc([c.city,c.state].filter(Boolean).join(', '))}</p>`:''}${c.waiting?waitTag(c):''}</div>${c.roles?`<span class="pill" style="--c:var(--link)">${esc(c.roles)}</span>`:''}</div>${wayIcons(c)}${p.map(x=>person(x,c.id+':'+c.people.indexOf(x),'')).join('')}</article>`).join('')||'<div class="empty"><p>No matching contacts. Try a different search.</p></div>')+(found.length>climit?'<button class="btn b2 wide" data-more>Show more</button>':'');
}
const contactsView=()=>{const s=data.settings.contacts?.lastSync;return`<div class="ctl one"><input id="csearch" type="search" placeholder="Name, company, phone or address" aria-label="Search contacts" autocomplete="off" value="${esc(cquery)}"></div><main class="w" id="citems">${contactItems()}</main>${s?`<p class="m w">Last synced from Kinesys ${esc(new Date(s).toLocaleString('en-US',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}))}</p>`:''}`};
function dock(){
  const n=trips().filter(t=>(t.cancelled||status(t)!='done')&&next(t).you).length,on=location.hash=='#contacts',set=location.hash=='#settings';
  return`<nav class="dock" aria-label="Pages"><span class="brand">Work Travel</span><button data-go="" ${on||set?'':'aria-current="page"'}>${icon('M4 8h16v12H4zM9 8V4h6v4M4 13h16')}Travel${n?`<span class="badge" aria-label="${plural(n,'trip')} waiting on you">${n}</span>`:''}</button><button data-go="contacts" ${on?'aria-current="page"':''}>${icon('M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M2 21v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2M16 3.5a4 4 0 0 1 0 7M22 21v-2a5 5 0 0 0-4-4.9')}Contacts</button><button data-go="settings" ${set?'aria-current="page"':''}>${icon('M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5')}Settings</button></nav>`;
}
document.addEventListener('input',e=>{if(e.target.id=='csearch'){cquery=e.target.value;climit=60;$('#citems').innerHTML=contactItems();last=''}});

let cur=null,armed='',last='',listY=0;
const typing=()=>document.activeElement?.matches?.('#app input,#app textarea');
const head=(extra='',title='Travel')=>`<header><button class="back" data-go="" aria-label="Back to trips">${icon('M15 5l-7 7 7 7')}</button><h1>${title}</h1>${extra}</header>`;
// A screen that changes under a finger swallows the tap, so wait until it lifts.
let down=false,due=false;
addEventListener('pointerdown',()=>{down=true},true);
for(const e of['pointerup','pointercancel'])addEventListener(e,()=>{down=false;if(due)setTimeout(render)},true);
function render(){
  if(down){due=true;return}due=false;
  const m=location.hash.match(/^#t-(.+?)(?:-(trip|bookings|days|photos|report))?$/);cur=m&&data.trips[m[1]]||null;
  if(typing()&&state=='ready')return;
  // A trip shows its contact's phone, so it uses the contacts kept on this phone, or loads them once.
  if(cur&&state=='ready'&&!people&&!peeked){peeked=true;const kept=mem('wt:contacts');kept?merge(kept):setTimeout(()=>cstate||loadContacts())}
  let h=gate();
  const page=location.hash=='#contacts',refresh=`${page||cur||location.hash=='#settings'?'':checkBtn()}<button data-refresh aria-label="Refresh">${icon('M20 12a8 8 0 1 1-2.3-5.6M20 4v5h-5')}</button>`;
  if(!h&&page){if(!fresh&&!cstate)setTimeout(loadContacts);h=head(refresh,'Contacts')+contactsView()+`<button class="fab" data-form="contact" aria-label="Add contact">${icon('M12 5v14M5 12h14')}</button>`+dock()}
  if(!h&&location.hash=='#settings')h=head(refresh,'Settings')+settingsView()+dock();
  if(!h)h=head(refresh,cur?esc(cur.customer):'Travel')+(problem?`<p class="m warn" style="padding:8px 16px">${esc((problem==explain({code:'offline'})?'No connection.':problem)+` Showing your trips as of ${at(mem('wt:docs')?.at||Date.now())}.`)}</p>`:'')+
    `<div class="split">${listView()}<main id="detail">${cur?tripView(cur,m[2]||'trip'):''}</main><div class="empty pick"><h2>Pick a trip</h2><p>Its details open here.</p></div></div><button class="fab" data-form="trip" aria-label="Add trip">${icon('M12 5v14M5 12h14')}</button>`+dock();
  document.body.classList.toggle('open',!!cur&&state=='ready');
  if(h!==last){$('#app').innerHTML=last=h;const r=$('.tabs'),b=r?.querySelector('[aria-selected=true]');if(b&&b.offsetLeft+b.offsetWidth>r.offsetLeft+r.clientWidth)r.scrollLeft=r.scrollWidth}
}
document.addEventListener('input',e=>{if(e.target.id=='search'){query=e.target.value;$('#items').innerHTML=items();last=''}});
document.addEventListener('click',e=>{const s=e.target.closest?.('summary'),d=s?.parentElement;if(d?.dataset.fold)folds[d.dataset.fold]=!d.open});
document.addEventListener('input',e=>{const k=e.target.dataset?.draft;if(k)drafts[k]=e.target.value});
document.addEventListener('focusout',()=>setTimeout(()=>{if(!typing())render()},150));
document.addEventListener('change',async e=>{
  if(cur&&'perdiem'in(e.target.dataset||{})){const on=e.target.checked;e.target.blur();try{await store.save('trips',cur.id,{hotelPerDiem:on});toast(on?'Per diem hotel is on the report':'Per diem hotel is off')}catch(x){last='';render();toast(fail(x))}return}
  const el=e.target,f=el.dataset?.field;if(!f||!cur)return;const id=cur.id;let v=el.value.trim();
  if(f=='mie'||f=='lodging'){v=v.replace(/[$,\s]/g,'');if(v&&!/^\d*\.?\d+$/.test(v)){toast('Enter the rate as a number.');el.focus();return}v=num(v)}
  try{await store.save('trips',id,{[f]:v});last='';toast('Saved')}catch(x){toast(fail(x));el.focus()}
});

/* ---------- Forms ---------- */
const dlg=$('#dlg');let form=null;
const F={
 contact:{title:()=>'Add contact',col:'contacts',init:x=>x,fields:[['name','Name','text',{req:1}],['company','Company','text',{sug:'firm',hint:'Pick one you have, or type a new one'}],...CF.map(([k,l])=>[k,l,k=='email'?'email':k=='title'?'text':'tel'])],
  check:v=>{const c=people?.find(c=>!c.person&&plain(c.name)==plain(v.company));return c?.people.some(p=>plain(p.name)==plain(v.name))?'That person is already listed at '+c.name.replace(/\.$/,'')+'.':''},
  out:v=>({...v,addition:'person',status:'waiting',companyId:people?.find(c=>!c.person&&plain(c.name)==plain(v.company))?.id||'',addedAt:new Date().toISOString()})},
 details:{title:x=>x.who||x.company,col:'contacts',init:x=>x,fields:CF.map(([k,l])=>[k,l,k=='email'?'email':k=='title'?'text':'tel',{blank:1}]),
  check:v=>Object.values(v).some(Boolean)?'':'Fill in at least one detail.',
  out:(v,x)=>({...v,addition:'details',status:'waiting',companyId:x.co,company:x.company,name:x.who,pid:x.pid,addedAt:new Date().toISOString()})},
 trip:{title:x=>x.id?'Edit trip':'Add trip',col:'trips',
  init:x=>({from:'IAD',needFlight:x.needs?.flight!==false,needHotel:x.needs?.hotel!==false,needCar:x.needs?.car!==false,...x}),
  fields:[['customer','Customer','text',{req:1,hint:'A name and city is enough, such as Acme Cleveland',sug:'firm'}],['contact','Customer contact (optional)','text',{sug:'firmPeople'}],['start','The leave date','range',{req:1,to:'end',label:'Dates'}],['end','The return date','inrange',{req:1}],['needFlight','I need a flight','check'],['needHotel','I need a hotel','check'],['needCar','I need a rental car','check'],['enough','That is all Claude needs. It looks up the address, contact, project and airport, and asks you if more than one fits.','note'],['where','Where','text',{more:1,hint:'City or plant address'}],['siteFrom','First day on site','range',{more:1,to:'siteTo',label:'Days on site',hint:'Leave blank to use the flight times'}],['siteTo','Last day on site','inrange',{more:1}],['ask','Anything Claude should know','area',{more:1}],['so','Sales order or project number','text',{more:1}],['from','From airport','text',{half:1,more:1}],['to','To airport','text',{half:1,more:1}],['mie','GSA meals per day','money',{half:1,more:1}],['lodging','GSA lodging per night','money',{half:1,more:1}]],
  check:v=>v.end<v.start?'The return date is before the leave date.':gap(v.start,v.end)>60?'Trips can be up to 60 days.':v.siteFrom&&(v.siteFrom<v.start||v.siteFrom>v.end)||v.siteTo&&(v.siteTo<v.start||v.siteTo>v.end)?'The on site days are outside the trip dates.':v.siteFrom&&!v.siteTo?'Choose the last day on site too.':v.siteFrom&&v.siteTo&&v.siteTo<v.siteFrom?'The last day on site is before the first.':'',
  out:({needFlight,needHotel,needCar,...v},x)=>({...v,companyId:firm(v.customer)?.id||'',from:v.from.toUpperCase(),to:v.to.toUpperCase(),needs:{flight:needFlight,hotel:needHotel,car:needCar},...(x.id?{}:{picks:{},createdAt:new Date().toISOString()})})},
 booking:{title:x=>(x.id?'Edit ':'Add ')+KINDS[x.kind].toLowerCase()+' booking',col:'bookings',
  init:x=>{if(x.id)return x;const o=picked(cur,x.kind),n=gap(cur.start,cur.end);return{title:o?.title||'',detail:o?.detail||'',total:num(o?.est?null:o?.price),dropoff:x.kind=='car'?cur.carPlan?.drop||'':'',date:cur.start,vendor:{flight:'United Airlines',hotel:'Capital One Travel',car:'Hertz'}[x.kind],nights:n||1,arrive:o?.arrive||'',leave:o?.leave||'',...x}},
  fields:[['title','What is booked','text',{req:1}],['detail','Details','text',{hint:'Times, room or pick-up and return'}],['vendor','Booked with','text',{half:1}],['conf','Confirmation number','text',{half:1}],['total','Total cost','money',{half:1,req:1}],['date','Date for the report','date',{half:1,req:1}],['nights','Nights','int',{only:'hotel',half:1}],['arrive','Lands at the customer (local time)','datetime-local',{only:'flight'}],['leave','Flight home leaves (local time)','datetime-local',{only:'flight'}],['dropoff','Car goes back (local time)','datetime-local',{only:'car'}],['address','Hotel address','text',{only:'hotel'}],['address','Where the car goes back','text',{only:'car'}],['cancel','Cancellation terms','text'],['receipt','I have the receipt','check']],out:v=>v},
 expense:{title:x=>x.id?'Edit expense':'Add expense',col:'expenses',init:x=>({date:today()>=cur.start&&today()<=cur.end?today():cur.start,code:'T7',...x}),
  fields:[['code','Type','select',{of:CODES}],['desc','Description','text',{req:1}],['vendor','Vendor','text'],['amount','Amount','money',{half:1,req:1}],['date','Date','date',{half:1,req:1}],['receipt','I have the receipt','check']],out:v=>v},
 day:{title:x=>short(x.date),col:'days',init:x=>({...x,kind:tripDays(cur).find(d=>d.date==x.date)?.kind}),
  fields:[['kind','Type of day','select',{of:DAYK}],['done','What did you do?','area',{when:'work'}],['hrs','','hours'],['svcFrom','Service, start','time',{half:1,when:'work'}],['svcTo','End','time',{half:1,when:'work'}],['outFrom','Travel there, start','time',{half:1,when:'travel'}],['outTo','End','time',{half:1,when:'travel'}],['backFrom','Travel back, start','time',{half:1,when:'travel'}],['backTo','End','time',{half:1,when:'travel'}],['tz','Enter both ends of a trip in the same time zone.','note',{when:'travel'}],['title','Short title for the day','text',{more:1,hint:'Such as Commissioning, or Startup and training'}],['issues','Problems found and how you fixed them','area',{more:1}],['settings','Settings or logins you set up','area',{more:1}],['recs','Recommendations','area',{more:1}],['follow','Follow-up items','area',{more:1,hint:'One on each line'}]],
  check:v=>[['outFrom','outTo'],['svcFrom','svcTo'],['backFrom','backTo']].some(([a,b])=>!v[a]!=!v[b])?'Enter both a start and an end time.':'',out:v=>v}
};
// Suggestions while typing: companies for the customer, their people for the contact. Any other name is still fine.
const firms=()=>(people||[]).filter(c=>!c.person),firm=n=>n&&firms().find(c=>plain(c.name)==plain(n).trim());
const SUG={
 firm:()=>firms().map(c=>({v:c.name,sub:[c.city,c.state].filter(Boolean).join(', '),fill:{where:addr(c).replace(/\n/g,', ')}})),
 firmPeople:()=>{const c=firm($('#f-customer').value);return c?c.people.map(p=>({v:p.name,sub:p.title||''})):firms().flatMap(c=>c.people.map(p=>({v:p.name,sub:c.name,fill:{customer:c.name,where:addr(c).replace(/\n/g,', ')}})))}};
let filled={};
function suggest(el){
  const kind=el.dataset.sug,box=el.parentElement.querySelector('.sugs'),ws=plain(el.value).split(/\s+/).filter(Boolean),all=SUG[kind]();
  const small=kind=='firmPeople'&&!!firm($('#f-customer').value);
  let hits=ws.length||small?all.filter(s=>{const t=plain(s.v+' '+s.sub);return ws.every(w=>t.includes(w))}):[];
  if(ws.length)hits.sort((a,b)=>plain(b.v).startsWith(ws[0])-plain(a.v).startsWith(ws[0]));
  if(hits.length==1&&hits[0].v==el.value)hits=[];
  box.hits=hits.slice(0,6);
  box.innerHTML=box.hits.map((s,i)=>`<button type="button" data-hit="${i}"><b>${esc(s.v)}</b>${s.sub?`<small>${esc(s.sub)}</small>`:''}</button>`).join('');
}
function takeHit(b){
  const box=b.closest('.sugs'),s=box.hits[b.dataset.hit],el=box.parentElement.querySelector('input');el.value=s.v;
  // A picked company fills the place, unless the user typed something else there.
  for(const k in s.fill||{}){const f=$('#f-'+k);if(f&&(k=='customer'||!f.value||f.value==filled[k]))f.value=filled[k]=s.fill[k]}
  box.innerHTML='';mem(dkey(form),raw());
}
// One field for a stretch of days: tap the first day, then the last. The two dates live in hidden inputs, so saving and drafts work as before.
const pad=n=>String(n).padStart(2,'0');
function rangeField(n,o,v){
  return`<div class="range" data-a="${n}" data-b="${o.to}"><span class="rl" id="l-${n}">${esc(o.label)}</span><input type="hidden" id="f-${n}" name="${n}" value="${esc(v[n]??'')}"><input type="hidden" id="f-${o.to}" name="${o.to}" value="${esc(v[o.to]??'')}"><button type="button" class="rbtn" data-range aria-expanded="false" aria-describedby="l-${n}">${rangeText(v[n],v[o.to])}</button><div class="cal" hidden></div></div>`;
}
const rangeText=(a,b)=>a&&b?esc(a==b?short(a):short(a)+' to '+short(b)):a?esc(short(a))+' to …':'<span class="m">Choose dates</span>';
function drawCal(r,move=0){
  const A=$('#f-'+r.dataset.a),B=$('#f-'+r.dataset.b),cal=r.querySelector('.cal'),a=A.value,b=B.value;
  if(!r.dataset.m||!r.classList.contains('open')){const s=a||(r.dataset.a=='siteFrom'&&$('#f-start').value)||today();r.dataset.m=s.slice(0,7)}
  let[y,m]=r.dataset.m.split('-').map(Number);const d0=new Date(y,m-1+move,1);y=d0.getFullYear();m=d0.getMonth()+1;r.dataset.m=y+'-'+pad(m);r.classList.add('open');
  const n=new Date(y,m,0).getDate(),t=today(),leg=r.dataset.a=='start'?['the day you leave','the day you return']:['your first day on site','your last day on site'];
  cal.innerHTML=`<div class="cm1"><button type="button" data-month="-1" aria-label="Previous month">${icon('M15 5l-7 7 7 7')}</button><b aria-live="polite">${d0.toLocaleDateString('en-US',{month:'long',year:'numeric'})}</b><button type="button" data-month="1" aria-label="Next month">${icon('M9 5l7 7-7 7')}</button></div><div class="days">${'SMTWTFS'.split('').map(x=>`<i aria-hidden="true">${x}</i>`).join('')}${'<span></span>'.repeat(d0.getDay())}${Array.from({length:n},(_,i)=>{const d=r.dataset.m+'-'+pad(i+1),end=d==a||d==b;
    return`<button type="button" data-day="${d}" class="${end?'end':a&&b&&d>a&&d<b?'mid':''} ${d==t?'now':''}" aria-pressed="${end}" aria-label="${esc(fmt(d,{weekday:'long',month:'long',day:'numeric'}))}">${i+1}</button>`}).join('')}</div><p class="m">Tap ${a&&!b?leg[1]:leg[0]}.${a&&r.dataset.a!='start'?' <button type="button" class="txt" data-norange>Clear dates</button>':''}</p>`;
  cal.hidden=false;r.querySelector('.rbtn').innerHTML=rangeText(a,b);r.querySelector('.rbtn').setAttribute('aria-expanded','true');
}
function shutCal(r){r.classList.remove('open');r.querySelector('.cal').hidden=true;const b=r.querySelector('.rbtn');b.innerHTML=rangeText($('#f-'+r.dataset.a).value,$('#f-'+r.dataset.b).value);b.setAttribute('aria-expanded','false')}
function tapDay(r,d){
  const A=$('#f-'+r.dataset.a),B=$('#f-'+r.dataset.b);
  if(!A.value||B.value||d<A.value){A.value=d;B.value='';drawCal(r);r.querySelector(`[data-day="${d}"]`).focus()}
  else{B.value=d;shutCal(r);r.querySelector('.rbtn').focus()}
  mem(dkey(form),raw());
}
// The latest earlier day with service hours, offered with one tap. Nothing is filled in until it is tapped.
const lastHours=date=>tripDays(cur).filter(d=>d.date<date&&d.svc).at(-1);
// Travel or service boxes that don't fit the type of day are hidden, unless they already hold something.
function fitDay(){
  if(form?.type!='day')return;const k=$('#f-kind').value,on={work:k=='service'||k=='both',travel:k=='travel'||k=='both'},full={};
  for(const w of['work','travel'])full[w]=[...dlg.querySelectorAll(`[data-when=${w}] :is(input,textarea)`)].some(e=>e.value);
  for(const e of dlg.querySelectorAll('[data-when]'))e.hidden=!on[e.dataset.when]&&!full[e.dataset.when];
}
dlg.addEventListener('change',e=>{if(e.target.id=='f-kind')fitDay()});
const dkey=f=>`wt:${f.type}:${f.trip||''}:${f.x.id||f.x.date||f.x.kind||(f.x.co?f.x.co+f.x.who:'new')}`;
const fieldsOf=f=>F[f.type].fields.filter(([n,,,o])=>(!o?.only||o.only==f.x.kind)&&!(o?.blank&&f.x.has.includes(n)));
function openForm(type,x,vals){
  filled={};const f=form={type,x,trip:['trip','contact','details'].includes(type)?'':cur.id},S=F[type],draft=vals||mem(dkey(f)),v={...S.init(x),...draft};
  const one=([n,l,ty,o={}])=>{
    const a=`id="f-${n}" name="${n}"`,lab=esc(l)+(o.hint?`<small>${esc(o.hint)}</small>`:''),val=v[n]??'';
    const w=o.when?`data-when="${o.when}"`:'';
    if(ty=='note')return`<p class="m" ${w}>${lab}</p>`;
    if(ty=='hours'){const h=!v.svcFrom&&!v.svcTo&&lastHours(x.date);return h?`<div data-when="work"><button type="button" class="chkb" data-usehours="${esc(h.svcFrom+'|'+h.svcTo)}">Same hours as ${esc(fmt(h.date,{weekday:'short'}))}, ${clock(h.svcFrom)} to ${clock(h.svcTo)}</button></div>`:''}
    if(ty=='inrange')return'';if(ty=='range')return rangeField(n,o,v);
    if(ty=='check')return`<label class="chk"><input type="checkbox" ${a} ${val?'checked':''}>${lab}</label>`;
    const c=ty=='area'?`<textarea ${a}>${esc(val)}</textarea>`:ty=='select'?`<select ${a}>${Object.entries(o.of).map(([k,t])=>`<option value="${k}" ${k==val?'selected':''}>${esc(t)}</option>`).join('')}</select>`:`<input ${a} ${ty=='money'?'type="text" inputmode="decimal"':ty=='int'?'type="text" inputmode="numeric"':`type="${ty}"`} value="${esc(val)}" ${n=='from'||n=='to'?'maxlength="3" autocapitalize="characters"':''} autocomplete="off" ${o.sug?`data-sug="${o.sug}"`:''}>`;
    return o.sug?`<div class="sug"><label for="f-${n}">${lab}</label>${c}<div class="sugs"></div></div>`:`<label class="${o.half?'half':''}" ${w}>${lab}${c}</label>`};
  dlg.innerHTML=`<form novalidate><div class="top"><h2>${esc(S.title(x))}</h2><button type="button" class="txt" data-close>Close</button></div>${draft?'<p>Your unsaved changes are back. <button type="button" class="txt" data-discard>Discard them</button></p>':''}${(all=>{const more=all.filter(f=>f[3]?.more);return all.filter(f=>!f[3]?.more).map(one).join('')+(more.length?`<details ${(type=='day'?more.some(f=>v[f[0]]):x.id)?'open':''}><summary>${type=='day'?'Title, problems, settings and follow-ups':'More details (optional)'}</summary><div>${more.map(one).join('')}</div></details>`:'')})(fieldsOf(f))}<p class="warn" id="err" role="alert"></p><button class="btn ${type=='day'?'stick':''}" id="save">Save</button>${x.id&&type!='day'?`<button type="button" class="txt warn" data-del>Delete this ${type}</button>`:''}</form>`;
  fitDay();if(!dlg.open)dlg.showModal();dlg.scrollTop=0;
}
const raw=()=>Object.fromEntries(fieldsOf(form).filter(f=>!['note','hours'].includes(f[2])).map(([n,,ty])=>{const e=$('#f-'+n);return[n,ty=='check'?e.checked:e.value.trim()]}));
function closeForm(saved){if(saved)mem(dkey(form),null);else if(mem(dkey(form)))toast('Your unsaved changes are kept for next time.');form=null;armed='';dlg.close()}
dlg.addEventListener('cancel',e=>{e.preventDefault();closeForm()});
dlg.addEventListener('input',e=>{mem(dkey(form),raw());if(e.target.dataset.sug)suggest(e.target)});
dlg.addEventListener('focusin',e=>{if(!e.target.matches('input,textarea,select'))return;for(const b of dlg.querySelectorAll('.sugs'))if(b.parentElement!=e.target.parentElement)b.innerHTML='';if(e.target.dataset.sug)suggest(e.target)});
dlg.addEventListener('submit',async e=>{
  e.preventDefault();const f=form,S=F[f.type],v=raw(),err=$('#err'),need=n=>{const e=$('#f-'+n),d=e.closest('details');if(d)d.open=true;(e.type=='hidden'?e.closest('.range').querySelector('.rbtn'):e).focus()};err.textContent='';
  for(const[n,l,ty,o]of fieldsOf(f)){
    if(o?.req&&!v[n]){err.textContent=l+' is needed.';need(n);return}
    if(ty=='money'||ty=='int'){const x=v[n].replace(/[$,\s]/g,'');if(x&&!(ty=='int'?/^\d+$/:/^\d*\.?\d+$/).test(x)){err.textContent=l+' should be a number.';need(n);return}v[n]=num(x)}
  }
  const bad=S.check?.(v);if(bad){err.textContent=bad;return}
  const b=$('#save');b.disabled=true;b.textContent='Saving…';
  try{
    const moved=f.type=='trip'&&f.x.id&&(v.start!=f.x.start||v.end!=f.x.end)&&Object.keys(KINDS).some(k=>opts(f.x,k).length&&!books(f.x,k).length);
    const out=S.out(v,f.x),isDay=f.type=='day',id=isDay?f.trip+'_'+f.x.date:f.x.id||(f.newId??=store.id());
    if(f.x.id)await store.save(S.col,id,isDay?{...out,tripId:f.trip,date:f.x.date}:out);
    else await store.save(S.col,id,{id,...out,...(f.trip?{tripId:f.trip}:{}),...(isDay?{date:f.x.date}:{}),...(f.type=='booking'?{kind:f.x.kind}:{})});
    if(S.col=='contacts'){merge([...rawContacts,{id,...out}]);last='';render()}
    if(isDay)sentDay(id);closeForm(true);toast(moved?'Dates changed. Old options were cleared.':'Saved');if(moved)store.load();if(f.type=='trip'&&!f.x.id){tab=group(data.trips[id]);location.hash='t-'+id;last='';render()}
  }catch(e){
    // No signal: a day's notes wait on this phone and go out by themselves later.
    if(f.type=='day'&&['offline','server'].includes(e?.code)&&keepDay(f.trip+'_'+f.x.date,{...S.out(v,f.x),date:f.x.date,tripId:f.trip})){closeForm(true);last='';render();toast('Saved on this phone. It will be sent when you have a signal.');return}
    err.textContent=fail(e);b.disabled=false;b.textContent='Save'}
});
async function remove(){
  const f=form;await store.hide(F[f.type].col,f.x.id);closeForm(true);if(f.type=='trip')location.hash='';toast('Deleted');
}

/* ---------- Taps ---------- */
// Opens the trip page at a question or a field.
function jump(to){
  const t=cur,f=['so','mie','lodging','hotelAddr'].includes(to),here=location.hash==`#t-${t.id}`||location.hash==`#t-${t.id}-trip`;if(f)folds[t.id+'info']=true;
  const show=()=>{const e=f?$('#i-'+to):to=='ask'?$('.note.ask'):$('.dtabs');if(!e)return;e.scrollIntoView({block:f?'center':'start',behavior:'smooth'});if(f)e.focus({preventScroll:true})};
  if((f||to=='ask')&&!here){addEventListener('hashchange',()=>setTimeout(show),{once:true});location.hash=`t-${t.id}-trip`}else{last='';render();show()}
}
document.addEventListener('click',async e=>{
  const b=e.target.closest('button');if(!b)return;const d=b.dataset;
  if(armed=='approve'&&!('approve'in d)||armed=='cancel'&&!('cancelyes'in d||'copyconf'in d)||armed=='sr'&&!('srask'in d)||armed=='server'&&!('sendserver'in d)){armed='';render()}
  try{
    if('go'in d){if(!cur)listY=scrollY;location.hash=d.go}
    else if(d.tab){tab=d.tab;query='';render();scrollTo(0,0)}
    else if('refresh'in d){b.disabled=true;await store.load();if(location.hash=='#contacts')await loadContacts();b.disabled=false;toast(problem||'Up to date')}
    else if(d.person){opened.has(d.person)?opened.delete(d.person):opened.add(d.person);$('#citems').innerHTML=contactItems();last=''}
    else if('more'in d){climit+=60;$('#citems').innerHTML=contactItems();last=''}
    else if('recontact'in d)await loadContacts();
    else if('cancel'in d){armed='cancel';render();$('#cancel')?.scrollIntoView({block:'center',behavior:'smooth'})}
    else if('cancelyes'in d){b.disabled=true;await store.save('trips',cur.id,{cancelled:new Date().toISOString(),completed:true,cancelDone:null,srAsk:null,photoAsk:null,byClaude:null,confirm:null,relook:null,booked:null});armed='';tab='cancelled';last='';render();scrollTo(0,0);toast('Trip cancelled')}
    else if('cancelno'in d);
    else if('uncancel'in d){const t=cur,gone=books(t).filter(x=>t.cancelDone?.[x.id]);b.disabled=true;
      // Bookings that really were cancelled don't come back with the trip.
      for(const x of gone)await store.hide('bookings',x.id);
      await store.save('trips',t.id,{cancelled:null,completed:false,cancelDone:null,archived:null});tab=group(data.trips[t.id]);last='';render();scrollTo(0,0);toast('Trip is back in '+TABS[tab][0])}
    else if('archive'in d){b.disabled=true;await store.save('trips',cur.id,{archived:new Date().toISOString()});location.hash='';last='';render();toast('Moved to Archived. It is listed in Settings.')}
    else if(d.bkdone){b.disabled=true;await store.save('trips',cur.id,{cancelDone:{...cur.cancelDone,[d.bkdone]:!cur.cancelDone?.[d.bkdone]}})}
    else if(d.pic)await showPic(d.pic);
    else if('picclose'in d)pdlg.close();
    else if(d.readd){b.disabled=true;const on=d.readd!='all'&&d.readd;for(const p of on?[data.photos[on]]:list('photos',cur.id).filter(p=>p.gone&&!p.readd))await store.save('photos',on||p.id,{readd:new Date().toISOString()});last='';render();if(on)showPic(on)}
    else if(d.picdel){if(armed!='pic'){armed='pic';b.textContent='Tap again to delete'}else{armed='';b.disabled=true;try{await deletePic(d.picdel)}finally{b.disabled=false}}}
    else if('sendpics'in d){stuck='';sendPhotos();render()}
    else if('srask'in d){if(!cur.srError&&armed!='sr'){armed='sr';render()}else{armed='';b.disabled=true;await store.save('trips',cur.id,{srAsk:new Date().toISOString(),srError:null})}}
    else if('srstop'in d){b.disabled=true;await store.save('trips',cur.id,{srAsk:null})}
    else if('sendserver'in d){b.disabled=true;await store.save('trips',cur.id,{photoError:null})}
    else if('zip'in d){const was=b.textContent;b.disabled=true;try{await downloadAll(cur,b);toast('Photos downloaded')}catch{toast('The download stopped. Check your connection and try again.')}finally{b.disabled=false;b.textContent=was;last='';render()}}
    else if('complete'in d){const c=!cur.completed;b.disabled=true;await store.save('trips',cur.id,{completed:c});tab=group(cur);render();toast((c?'Moved to ':'Moved back to ')+TABS[tab][0])}
    else if(d.form=='contact')openForm('contact',{});
    else if(d.form=='details'){const c=people.find(x=>x.id==d.c),p=d.p===''?c:c.people[d.p];openForm('details',{co:c.id,company:c.person?'':c.name,who:p==c&&!c.person?'':p.name,pid:p.pid||'',has:CF.map(f=>f[0]).filter(f=>p[f])})}
    else if(d.form=='trip'&&!fresh&&!cstate){loadContacts();openForm('trip',d.id?{...data.trips[d.id],id:d.id}:{})}
    else if(d.form){const c=F[d.form].col;openForm(d.form,d.form=='day'?{...data.days[cur.id+'_'+d.date],date:d.date}:d.id?{...data[c][d.id],id:d.id}:d.kind?{kind:d.kind}:{})}
    else if(d.hit)takeHit(b);
    else if('range'in d){const r=b.closest('.range');r.classList.contains('open')?shutCal(r):drawCal(r)}
    else if(d.month){const r=b.closest('.range');drawCal(r,+d.month);r.querySelector(`[data-month="${d.month}"]`).focus()}
    else if(d.day)tapDay(b.closest('.range'),d.day);
    else if('norange'in d){const r=b.closest('.range');$('#f-'+r.dataset.a).value=$('#f-'+r.dataset.b).value='';mem(dkey(form),raw());shutCal(r)}
    else if('close'in d)closeForm();
    else if('discard'in d){mem(dkey(form),null);openForm(form.type,form.x)}
    else if('del'in d){if(armed!='del'){armed='del';b.textContent=form.type=='trip'?'Tap again to delete the trip and everything in it':'Tap again to delete'}else{b.disabled=true;await remove()}}
    else if(d.ans||d.sendans){const id=d.ans||d.sendans,v=d.ans?data.notes[id].options[d.i]:$('#n-'+id).value.trim();if(!v){toast('Type an answer first.');return}
      document.activeElement?.blur?.();b.disabled=true;await store.save('notes',id,{answer:String(v).slice(0,2000),answeredAt:new Date().toISOString()});delete drafts[id];toast('Answer saved')}
    else if(d.booked||d.unbooked){const k=d.booked||d.unbooked;b.disabled=true;delete folds[cur.id+k];await store.save('trips',cur.id,{booked:{...cur.booked,[k]:d.booked?{at:new Date().toISOString()}:null}});toast(d.booked?'Claude will check your email':'Marked as not booked')}
    else if(d.book){b.disabled=true;await store.save('trips',cur.id,{byClaude:{...cur.byClaude,[d.book]:{opt:cur.picks[d.book],total:data.options[cur.picks[d.book]]?.price??null,at:new Date().toISOString()}},confirm:{...cur.confirm,[d.book]:null}});toast('Sent to Claude')}
    else if(d.stopbook){b.disabled=true;await store.save('trips',cur.id,{byClaude:{...cur.byClaude,[d.stopbook]:null},confirm:{...cur.confirm,[d.stopbook]:null}});toast('Stopped')}
    else if('findhotel'in d){b.disabled=true;delete folds[cur.id+'hotel'];await store.save('trips',cur.id,{needs:{...cur.needs,hotel:true},relook:{at:new Date().toISOString(),why:'asked',kinds:[...new Set([...(cur.relook?.kinds||[]),'hotel'])]}});toast('Claude will look up hotels')}
    else if(d.ck){b.disabled=true;await store.save('trips',cur.id,{checks:{...cur.checks,[d.ck]:!cur.checks?.[d.ck]}})}
    else if(d.todo){b.disabled=true;await store.save('trips',cur.id,{todos:cur.todos.map(x=>x.id==d.todo?{...x,done:!x.done}:x)})}
    else if(d.untodo){b.disabled=true;await store.save('trips',cur.id,{todos:cur.todos.filter(x=>x.id!=d.untodo)})}
    else if('addtodo'in d){const t=cur,k='todo'+t.id,v=$('#n-todo').value.trim().slice(0,200);if(!v){toast('Type an item first.');return}
      document.activeElement?.blur?.();b.disabled=true;await store.save('trips',t.id,{todos:[...(t.todos||[]),{id:Date.now().toString(36),text:v,done:false}]});delete drafts[k];last='';render()}
    else if(d.reans){b.disabled=true;await store.save('notes',d.reans,{answer:''})}
    else if(d.seen){b.disabled=true;await store.save('notes',d.seen,{seen:true})}
    else if(d.delopt||d.delall){
      if(b.dataset.sure!='1'){for(const x of document.querySelectorAll('[data-sure]')){x.innerHTML=x.dataset.was;delete x.dataset.sure}b.dataset.was=b.innerHTML;b.dataset.sure='1';b.textContent=d.delopt?'Delete?':'Tap again to delete all';return}
      const t=cur,ids=d.delopt?[d.delopt]:opts(t,d.delall).map(o=>o.id),picks=Object.fromEntries(Object.entries(t.picks||{}).map(([k,v])=>[k,ids.includes(v)?null:v]));b.disabled=true;last='';
      if(JSON.stringify(picks)!=JSON.stringify(t.picks||{}))await store.save('trips',t.id,{picks});
      await Promise.all(ids.map(i=>store.hide('options',i)));toast(ids.length>1?'Options deleted':'Option deleted')}
    else if(d.relook){b.disabled=true;await store.save('trips',cur.id,{relook:{at:new Date().toISOString(),why:'asked',kinds:[...new Set([...(cur.relook?.kinds||[]),d.relook])]}});toast('Claude will look up new options')}
    else if(d.pick){const o=data.options[d.pick],k=o.leg?o.leg=='out'?'flightOut':'flightBack':o.kind,on=cur.picks?.[k]!=o.id;b.disabled=true;if(o.leg)delete folds[cur.id+o.leg];else if(on)delete folds[cur.id+o.kind];await store.save('trips',cur.id,{picks:{...cur.picks,[k]:on?o.id:null},...(cur.byClaude?.[k]?{byClaude:{...cur.byClaude,[k]:null},confirm:{...cur.confirm,[k]:null}}:{})})}
    else if(d.got){const[c,id]=d.got.split(':');b.disabled=true;await store.save(c,id,{receipt:true});toast('Receipt marked as saved')}
    else if('usehours'in d){const[a,z]=d.usehours.split('|');$('#f-svcFrom').value=a;$('#f-svcTo').value=z;mem(dkey(form),raw());b.hidden=true}
    else if(d.jump)jump(d.jump);
    else if('approve'in d){if(armed!='approve'){armed='approve';render()}else{armed='';const r=report(cur);b.disabled=true;await store.save('reports',cur.id,{tripId:cur.id,body:frozen(cur,r),missing:r.miss,approvedAt:new Date().toISOString()});toast('Report approved')}}
    else if('out'in d){const n=Object.keys(unsent()).length,w=waiting.length;if((n||w)&&armed!='out'){armed='out';b.textContent=`Tap again to lose ${[n&&'unsent notes',w&&plural(w,'photo')].filter(Boolean).join(' and ')}`;toast(n?'Some day notes have not been sent yet.':'Some photos are not uploaded yet.');return}armed='';b.disabled=true;await deviceOff().catch(()=>{});signOut()}
    else if('check'in d){b.disabled=true;await store.checkNow();setTimeout(()=>store.load(),4000)}
    else if('pushon'in d){b.disabled=true;await deviceOn();b.disabled=false}
    else if('pushoff'in d){b.disabled=true;await deviceOff();render()}
    else if('testpush'in d){b.disabled=true;await store.testNotice();toast('Test sent');b.disabled=false}
    else if('retry'in d){state='loading';render();await store.load()}
    else if(d.copyconf){await navigator.clipboard.writeText(d.copyconf);toast(d.copyconf+' copied')}
    else if('copy'in d){await navigator.clipboard.writeText(report(cur).notes);toast('Notes copied')}
  }catch(x){b.disabled=false;last='';render();toast('copy'in d||d.copyconf?'Could not copy. Press and hold the text instead.':fail(x))}
});
document.addEventListener('change',async e=>{
  const k=e.target.dataset?.notice;if(!k)return;const on=e.target.checked;e.target.blur();
  try{await store.save('settings','notify',{[k]:on})}catch(x){last='';render();toast(fail(x))}
});
addEventListener('hashchange',()=>{armed='';document.activeElement?.blur?.();const id=cur?.id;render();if(cur?.id!=id)scrollTo(0,cur?0:listY)});

document.addEventListener('submit',async e=>{
  if(e.target.id!='auth')return;e.preventDefault();
  const email=$('#a-email').value.trim(),password=$('#a-pass').value,err=$('#aerr'),b=e.target.querySelector('.btn');
  err.textContent='';b.disabled=true;
  try{
    keep(await http('/auth/v1/token?grant_type=password',{email,password}));state='loading';render();await store.load();lookDevice().catch(()=>{});
  }catch(x){err.textContent=explain(x);b.disabled=false}
});

/* ---------- Start ---------- */
if(/(access_token|error)=/.test(location.hash)){
  const ok=location.hash.includes('access_token=');history.replaceState(null,'',location.pathname);
  toast(ok?'Email confirmed. Sign in now.':'That link has expired. Sign in, or create the account again.');
}
state=session?'loading':'signin';if(session)store.open();render();
if(session)store.load();
loadWaiting().then(sendPhotos).catch(()=>{});addEventListener('online',()=>sendPhotos());
const again=()=>{if(['ready','blocked'].includes(state)&&!document.hidden&&session)store.load()};
document.addEventListener('visibilitychange',again);setInterval(again,60000);setInterval(()=>{if(checking())again()},8000);
document.addEventListener('visibilitychange',()=>document.hidden||lookDevice().catch(()=>{}));
if('serviceWorker'in navigator){
  navigator.serviceWorker.register('sw.js').catch(()=>{}).then(()=>session&&lookDevice()).catch(()=>{});
  navigator.serviceWorker.addEventListener('message',e=>{if(/^[\w-]*$/.test(e.data?.go??'!')){location.hash=e.data.go;store.load()}});
}else lookDevice().catch(()=>{});
