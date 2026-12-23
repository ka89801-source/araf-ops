const {test}=require('node:test');const assert=require('node:assert/strict');const vm=require('node:vm');const fs=require('node:fs');const path=require('node:path');
const files=['data','core','app','views','views2','views3','letters','live-store','live','excel','live-actions'];
function context(){const c=vm.createContext({console,URL,URLSearchParams,Intl,Date,Set,Map,AbortController,Blob,setTimeout:()=>1,clearTimeout(){},setInterval:()=>1,clearInterval(){},localStorage:{getItem:()=>null,setItem(){}},document:{addEventListener(){},querySelector:()=>null,querySelectorAll:()=>[],documentElement:{dataset:{theme:'light'}}},window:{addEventListener(){}},location:{hash:''},navigator:{}});vm.runInContext(files.map(f=>fs.readFileSync(path.join(__dirname,'../araf-ops-src',f+'.js'),'utf8')).join('\n'),c);return c;}
test('empty real database renders every view without mock rows',()=>{const c=context();vm.runInContext('rebuildMetrics()',c);assert.equal(vm.runInContext('REQUESTS.length+TEAM.length+ENTITIES.length+ACTIVATIONS.length+TICKETS.length',c),0);for(const name of ['home','requests','cases','team','activity','support','business','flow']){const html=vm.runInContext(`VIEWS.${name}()`,c);assert.equal(typeof html,'string');const bad=html.match(/.{0,60}(?:NaN|undefined|EMP-00|فهد المطيري).{0,60}/);assert.equal(bad?.[0],undefined,name+': '+bad?.[0]);}});
test('live mappings preserve actual case classification and supplied service name',()=>{const c=context();const r=vm.runInContext(`mapRequest({id:'r',service_type:'case_representation',service_name:'نزاع عمالي فعلي',customer_name:'العميل',status:'new',payment_status:'paid',created_at:'2026-09-22T09:00:00Z',notes:[]})`,c);assert.equal(r.kind,'cases');assert.equal(r.service_name,'نزاع عمالي فعلي');assert.equal(r.customer,'العميل');});
test('nonempty request detail and lists render real values safely',()=>{const c=context();vm.runInContext(`TEAM.push(mapEmployee({id:'e',full_name:'Test',status:'active',created_at:'2026-01-01'}));ME='e';REQUESTS.push(mapRequest({id:'r',customer_name:'<img src=x onerror=alert(1)>',customer_phone:'0500',details:'Real details',service_type:'consultation',status:'new',payment_status:'paid',created_at:'2026-09-21',notes:[],attachments:[{name:'file.pdf',url:'https://example.com/file.pdf'}]}));rebuildMetrics()`,c);const html=vm.runInContext('reqTable(REQUESTS)+reqPanel("r").body+reqPanel("r").head',c);assert.match(html,/Real details/);assert.match(html,/https:\/\/example.com\/file.pdf/);assert.doesNotMatch(html,/<img src=x/);});
test('business snapshot preserves cycle usage, real rows, and cancelled requests',()=>{const c=context();vm.runInContext(`applyBusiness({entities:[{id:'org1',name:'Actual Org',plan_key:'asas',subscription_status:'active',current_cycle_start:'2026-09-01',current_cycle_end:'2026-09-30'}],requests:[{id:'br1',entity_id:'org1',subject:'Actual Request',service_key:'consult',status:'cancelled',created_at:'2026-09-01'}],usage:[{entity_id:'org1',service_key:'consult',cycle_start:'2026-09-01',cycle_end:'2026-09-30',units:2},{entity_id:'org1',service_key:'consult',cycle_start:'2026-08-01',cycle_end:'2026-08-31',units:9}]});rebuildMetrics()`,c);assert.equal(vm.runInContext('ENTITIES[0].usage.consult',c),2);assert.match(vm.runInContext('VIEWS.business()',c),/Actual Request/);const html=vm.runInContext("S.bizTab='entities';VIEWS.business()",c);assert.match(html,/Actual Org/);assert.equal(/NaN|undefined/.test(html),false);});
test('deletion is red and directly visible in every request presentation, with different labels by actor',()=>{
 const c=context();vm.runInContext(`ME='e1';LIVE.store={user:{id:'e1',role:'admin'}};REQUESTS.push(mapRequest({id:'r',customer_name:'Client',status:'new',payment_status:'paid',created_at:'2026-10-01'}));`,c);
 assert.equal(vm.runInContext('CTX.req("r").at(-1).l',c),'حذف الطلب');
 vm.runInContext(`LIVE.deletes=[{id:'d',request_id:'r',status:'pending',requested_by:'e1'}]`,c);
 for(const expr of ['reqTable(REQUESTS)','caseTable(REQUESTS)','caseCards(REQUESTS)','reqBoard(REQUESTS,"direct")']){
  const html=vm.runInContext(expr,c);assert.match(html,/delete-pending/);assert.match(html,/بانتظار اعتماد الحذف/);assert.match(html,/class="delete-marker"/);
 }
 vm.runInContext(`ME='e2';LIVE.store.user.id='e2'`,c);assert.equal(vm.runInContext('CTX.req("r").at(-1).l',c),'اعتماد الحذف');assert.match(vm.runInContext('reqTable(REQUESTS)',c),/اعتماد الحذف/);
 vm.runInContext(`LIVE.store.user.role='employee'`,c);assert.doesNotMatch(vm.runInContext('deleteMarker("r")',c),/>اعتماد الحذف</);
});
test('home messages render persisted data safely with unread and sender/recipient names',()=>{
 const c=context();vm.runInContext(`ME='e2';LETTERS.push(mapLetter({id:'99',from_id:'e1',to_id:'e2',from_name:'<script>x</script>',to_name:'Recipient',subject:'Actual subject',body:'<img src=x onerror=x>',urgent:true,created_at:'2026-10-01'}))`,c);
 assert.equal(vm.runInContext('unreadLetters()',c),1);const html=vm.runInContext('lettersSec()+letterPanel("99")().body',c);
 assert.match(html,/Actual subject/);assert.match(html,/غير مقروءة/);assert.doesNotMatch(html,/<script>x|<img src=x/);
 vm.runInContext(`upsertLetter({...LETTERS[0],read_at:'2026-10-02'})`,c);assert.equal(vm.runInContext('unreadLetters()',c),0);
});
test('administrator employee panel has a working message action without entity actions',()=>{
 const c=context();vm.runInContext(`ME='e1';TEAM.push(mapEmployee({id:'e2',full_name:'Employee',status:'active'}));LIVE.store={user:{role:'admin'}};openDrawer=render=>{globalThis.memberPanel=render()};openMember('e2')`,c);
 assert.match(c.memberPanel.foot,/data-a="messageEmployee"/);assert.doesNotMatch(c.memberPanel.foot,/deleteEntity/);
});
function actionContext(){const c=context();c.toasts=[];vm.runInContext(`ME='e1';closeModal=()=>{};rerender=()=>{};refreshDrawer=()=>{};livePaintStatus=()=>{};toast=m=>toasts.push(m);LIVE.store={user:{id:'e1'},verify:async()=>({id:'e1'})};`,c);return c;}
function fakeButton(){return {innerHTML:'تأكيد الإسناد',disabled:false,attrs:{},setAttribute(k,v){this.attrs[k]=v},removeAttribute(k){delete this.attrs[k]}};}
test('assignment UI responds immediately, waits for persistence, and skips whole-platform reload',async()=>{
 const c=actionContext();c.button=fakeButton();let confirmSave;c.saved=new Promise(resolve=>confirmSave=resolve);c.refreshes=0;
 vm.runInContext(`LIVE.refresh=async()=>{refreshes++;return new Promise(()=>{})};REQUESTS.push(mapRequest({id:'r',status:'new'}));`,c);
 const done=vm.runInContext(`LIVE.run('request:r',()=>saved,'حُفظ الإسناد',{button})`,c);
 assert.equal(c.button.disabled,true);assert.equal(c.button.attrs['aria-busy'],'true');assert.match(c.button.innerHTML,/جارٍ الحفظ/);assert.equal(c.toasts.length,0);
 confirmSave({data:{id:'r',status:'assigned',assigned_to:'e2'}});await done;
 assert.equal(c.refreshes,0);assert.equal(vm.runInContext('REQ("r").assigned_to',c),'e2');assert.equal(c.button.disabled,false);assert.equal(c.toasts[0],'حُفظ الإسناد');
});
test('failed save restores controls and leaves the request unchanged',async()=>{
 const c=actionContext();c.button=fakeButton();vm.runInContext(`REQUESTS.push(mapRequest({id:'r',status:'new'}))`,c);
 await vm.runInContext(`LIVE.run('request:r',async()=>{throw new Error('denied')},'saved',{button})`,c);
 assert.equal(c.button.disabled,false);assert.equal(vm.runInContext('REQ("r").status',c),'new');assert.deepEqual(c.toasts,['denied']);
});
test('refresh started before a saved mutation cannot replace its confirmed row',async()=>{
 const c=actionContext();let finish;c.oldRows=new Promise(resolve=>finish=resolve);
 vm.runInContext(`LIVE.store={user:{id:'e1'},all:async()=>[],requests:()=>oldRows,messages:async()=>[]};liveApi=async()=>({entities:[],requests:[]});REQUESTS.push(mapRequest({id:'r',status:'new'}));`,c);
 const refreshing=vm.runInContext('LIVE.refresh()',c);
 vm.runInContext(`LIVE.requestVersion++;REQUESTS.splice(0,1,mapRequest({id:'r',status:'assigned',assigned_to:'e2'}));`,c);
 finish([{id:'r',status:'new'}]);await refreshing;assert.equal(vm.runInContext('REQ("r").status',c),'assigned');
});

test('unrecognized pricing workflow states retain closure action and explicit terminal states do not',()=>{
 const c=context();vm.runInContext(`ME='e1';LIVE.store={user:{id:'e1',role:'admin'}};REQUESTS.push(mapRequest({id:'quoted',customer_name:'Priced request',status:'quoted',price:875,payment_status:'manual_pending',created_at:'2026-10-01'}))`,c);
 assert.equal(vm.runInContext('isOpen(REQ("quoted"))',c),true);
 assert.match(vm.runInContext('reqPanel("quoted").foot',c),/data-a="closeReq"/);
 for(const state of ['done','closed','cancelled']){vm.runInContext(`REQ('quoted').status='${state}'`,c);assert.doesNotMatch(vm.runInContext('reqPanel("quoted").foot',c),/data-a="closeReq"/);}
});
test('message delete action is offered only on messages sent by the current member',()=>{
 const c=context();vm.runInContext(`ME='e1';LETTERS.push(mapLetter({id:'1',from_id:'e1',to_id:'e2',from_name:'A',to_name:'B',subject:'Subject',body:'Body',created_at:'2026-10-01'}))`,c);
 assert.match(vm.runInContext('letterPanel("1")().foot',c),/data-a="deleteLetter"/);
 vm.runInContext("ME='e2'",c);assert.doesNotMatch(vm.runInContext('letterPanel("1")().foot',c),/data-a="deleteLetter"/);
});
test('home sent-message cards expose a separate direct delete button, incoming cards do not',()=>{
 const c=context();vm.runInContext(`ME='e1';LETTERS.push(mapLetter({id:'5',from_id:'e1',to_id:'e2',subject:'Sent',body:'Body',created_at:'2026-10-10'}))`,c);
 const html=vm.runInContext('lettersSec()',c);assert.match(html,/<article class="msg-card/);assert.match(html,/data-a="deleteLetter" data-id="5"/);assert.match(html,/data-a="sentLetters"/);
 vm.runInContext("ME='e2'",c);assert.doesNotMatch(vm.runInContext('lettersSec()',c),/data-a="deleteLetter"/);
});
test('reclassified cases move to direct services while retaining historical source and show service edit action',()=>{
 const c=context();vm.runInContext(`ME='e1';LIVE.store={user:{role:'admin'}};REQUESTS.push(mapRequest({id:'r',service_type:'official_letter',service_name:'صياغة خطاب رسمي',service_category:'الخدمات المباشرة',source:'custom_case',status:'new',payment_status:'paid',price:450}))`,c);
 assert.equal(vm.runInContext('REQ("r").kind',c),'direct');assert.equal(vm.runInContext('REQ("r").source',c),'custom_case');
 assert.match(vm.runInContext('reqPanel("r").foot',c),/data-a="changeService"/);
 assert.equal(vm.runInContext("mapRequest({service_type:'case_representation',service_category:'التوكيل في القضايا',source:'direct_services'}).kind",c),'cases');
});

test('message management button remains visible without locally recognized sent rows',()=>{
 const c=context();vm.runInContext("ME='new-employee'",c);assert.match(vm.runInContext('lettersSec()',c),/btn-danger.*data-a="sentLetters".*حذف رسائلي/);
 vm.runInContext(`LETTERS.push(mapLetter({id:'7',from_id:'old-employee',to_id:'other',subject:'Sent',body:'Body',created_at:'2026-10-10'}))`,c);
 assert.doesNotMatch(vm.runInContext('msgCard(LETTERS[0])',c),/data-a="deleteLetter"/);
 vm.runInContext("OWN_MESSAGE_IDS.add('7')",c);assert.match(vm.runInContext('msgCard(LETTERS[0])',c),/data-a="deleteLetter"/);
 assert.match(vm.runInContext("letterPanel('7')().foot",c),/data-a="deleteLetter"/);
});

test('closure note survives reload through existing notes and supersedes legacy text',()=>{
 const c=context();vm.runInContext(`ME='e1';LIVE.store={user:{id:'e1',role:'admin'}};REQUESTS.push(mapRequest({id:'closed',status:'done',closed_at:'2026-10-10',notes:[{text:'ordinary note'},{kind:'closure',text:'older closure'},{kind:'closure',text:'ملاحظة الإقفال <script>bad</script>',closure_status:'done'}]}))`,c);
 assert.equal(vm.runInContext('REQ("closed").close_note',c),'ملاحظة الإقفال <script>bad</script>');
 const panel=vm.runInContext('reqPanel("closed")',c);assert.match(panel.body,/ملاحظة الإغلاق/);assert.match(panel.body,/ملاحظة الإقفال &lt;script&gt;/);assert.doesNotMatch(panel.body,/<script>bad/);
 assert.equal(vm.runInContext("mapRequest({closing_note:'legacy',notes:[{kind:'closure',text:'latest'}]}).close_note",c),'latest');
 assert.equal(vm.runInContext("mapRequest({closing_note:'legacy'}).close_note",c),'legacy');
});

test('confirmed activities appear immediately, deduplicate and map action filters',()=>{
 const c=context();vm.runInContext(`LIVE.acceptActivity({id:'a1',request_id:'r1',action:'close',description:'إغلاق الطلب',created_by:'e1',created_at:'2026-10-11'});LIVE.acceptActivity({id:'a1',action:'close',description:'إغلاق الطلب',created_by:'e1',created_at:'2026-10-11'})`,c);
 assert.equal(vm.runInContext('LOG.length',c),1);assert.equal(vm.runInContext('LOG[0].type',c),'closed');assert.equal(vm.runInContext('LIVE.activityVersion',c),2);assert.match(vm.runInContext('VIEWS.activity()',c),/إغلاق الطلب/);
});

test('real activity rows retain actor, description and filters after reload',()=>{
 const c=context();
 for(const [action,type] of [['assigned','assigned'],['closed','closed'],['status_changed','status'],['note_added','note']]){
  c.activity={id:action,actor_id:'e1',action_type:action,description:'Persisted activity',created_at:'2026-10-11'};
  const row=vm.runInContext('mapActivity(activity)',c);assert.equal(row.by,'e1');assert.equal(row.type,type);assert.equal(row.text,'Persisted activity');
  vm.runInContext('LIVE.acceptActivity(activity)',c);
 }
 vm.runInContext("S.logF='note'",c);assert.match(vm.runInContext('VIEWS.activity()',c),/Persisted activity/);
});

test('revenue month uses Saudi closure dates and total spans years, excluding unfinished requests',()=>{
 const c=context();vm.runInContext(`REQUESTS.push(...[
 {status:'done',price:100,closed_at:new Date('2026-09-30T21:00:00Z')},
 {status:'done',price:50,closed_at:new Date('2026-10-10T10:00:00Z')},
 {status:'done',price:200,closed_at:new Date('2026-09-30T20:59:59Z')},
 {status:'done',price:300,closed_at:new Date('2025-10-01T00:00:00Z')},
 {status:'done',price:25,closed_at:null},
 {status:'cancelled',price:900,closed_at:new Date('2026-10-10')},
 {status:'progress',price:700,closed_at:null}]);`,c);
 const result=vm.runInContext("revenueTotals(new Date('2026-10-11T09:00:00Z'))",c);
 assert.equal(result.month,150);assert.equal(result.total,675);assert.equal(result.previousMonth,200);
 vm.runInContext("REQUESTS.splice(0);REQUESTS.push({status:'done',price:75,closed_at:new Date('2026-12-31T21:00:00Z')},{status:'done',price:45,closed_at:new Date('2026-12-31T20:59:59Z')})",c);
 const january=vm.runInContext("revenueTotals(new Date('2027-01-05T09:00:00Z'))",c);assert.equal(january.month,75);assert.equal(january.previousMonth,45);assert.equal(january.total,120);
});

test('top services group by saved service name and clicking matches exactly the counted requests',()=>{
 const c=context();vm.runInContext(`REQUESTS.push(...[
 {id:'1',service_type:'الخدمات المباشرة',service_name:'مراجعة عقد',status:'done'},
 {id:'2',service_type:'contract_review',service_name:'مراجعة عقد',status:'new'},
 {id:'3',service_type:'الخدمات المباشرة',service_name:'صياغة خطاب رسمي',status:'cancelled'},
 {id:'4',service_type:'التوكيل في القضايا',service_name:'قضية عمالية',status:'new'},
 {id:'5',service_type:'التوكيل في القضايا',service_name:'قضية أحوال شخصية',status:'done'},
 {id:'6',service_type:'custom_service',service_name:'خدمة خاصة "مختلفة"',status:'new'},
 {id:'7',service_type:'custom_service',service_name:'',status:'new'},
 {id:'8',service_type:'خدمات ناجز',service_name:'خدمات ناجز',status:'new'},
 {id:'9',service_type:'case_representation',service_name:'مراجعة عقد',status:'new'}
 ].map(mapRequest))`,c);
 vm.runInContext("go=route=>{location.hash='#/'+route}",c);const groups=vm.runInContext('serviceGroups()',c);assert.equal(groups.reduce((n,g)=>n+g.count,0),9);assert.equal(groups[0].name,'مراجعة عقد');assert.equal(groups[0].count,2);
 for(const g of groups){c.group=g;vm.runInContext(`S.q='stale search';A.goService({dataset:{v:group.key,kind:group.kind}})`,c);const rows=vm.runInContext('filtered(group.kind)',c);assert.equal(rows.length,g.count);assert.equal(vm.runInContext('S.q',c),'');assert.equal(vm.runInContext('location.hash',c),g.kind==='cases'?'#/cases':'#/requests');assert.ok(rows.every(r=>r.service_name===g.name));}
 const html=vm.runInContext('topServices()',c);assert.doesNotMatch(html,/>custom_service</);assert.match(html,/&quot;/);assert.equal(vm.runInContext("REQ('8').service",c),'najiz');
});
test('revenue chart and totals share Saudi boundaries and keep halalas',()=>{
 const c=context();vm.runInContext(`nowDate=()=>new Date('2026-10-11T09:00:00Z');REQUESTS.push(...[
 {id:'1',service_type:'consultation',status:'done',price:'100.25',closed_at:'2026-09-30T21:00:00Z'},
 {id:'2',service_type:'consultation',status:'done',price:'50.10',closed_at:'2026-09-30T20:59:59Z'},
 {id:'3',service_type:'consultation',status:'done',price:'0.20',closed_at:null},
 {id:'4',service_type:'consultation',status:'cancelled',price:'900.00',closed_at:'2026-10-10'}
 ].map(mapRequest));rebuildMetrics()`,c);
 const result=vm.runInContext('revenueTotals()',c);assert.equal(result.month,100.25);assert.equal(result.total,150.55);assert.equal(result.undated,1);assert.equal(vm.runInContext('REV_MONTH[9]*1000',c),result.month);assert.equal(vm.runInContext('REV_MONTH[8]*1000',c),50.1);
 assert.match(vm.runInContext('earnHero()',c),/150\.55/);assert.match(vm.runInContext('earnHero()',c),/بلا تاريخ إغلاق/);
});

test('saved English service titles are retained and subscriptions do not distort lifetime revenue chart',()=>{
 const c=context();assert.equal(vm.runInContext("mapRequest({service_type:'custom_service',service_name:'Consulting'}).service_name",c),'Consulting');
 vm.runInContext("rebuildMetrics();ENTITIES.push({sub:'active',plan:'asas'})",c);
 const html=vm.runInContext('earnHero()',c);assert.doesNotMatch(html,/من الإيراد<br>متكرر/);assert.match(html,/القيمة الشهرية للباقات النشطة/);assert.match(html,/طلبات مكتملة/);
});

test('saved Arabic service names are not rewritten through catalog aliases',()=>{
 const c=context();assert.equal(vm.runInContext("mapRequest({service_type:'case_study',service_name:'دراسة قضية والتوكيل'}).service_name",c),'دراسة قضية والتوكيل');
 assert.equal(vm.runInContext("mapRequest({service_type:'case_study',service_name:''}).service_name",c),'طلب دراسة قضية');
});
test('funnel uses the same total denominator with non-nested historical records and exact drilldown',()=>{
 const c=context();vm.runInContext(`REQUESTS.push(...[
 {id:'f1',status:'done',service_type:'consultation'},
 {id:'f2',status:'progress',service_type:'case_representation',contacted_at:'2026-10-01'},
 {id:'f3',status:'closed',service_type:'case_representation',assigned_to:'e'}
 ].map(mapRequest))`,c);
 assert.deepEqual(Array.from(vm.runInContext('pipeStats().v',c)),[3,1,1,1,1]);
 assert.equal(vm.runInContext('pipeStats().conv',c),33.3);
 assert.equal(vm.runInContext("pipeRequests('in').length",c),3);
 assert.equal(vm.runInContext("pipeRequests('progress')[0].id",c),'f2');
 const html=vm.runInContext('funnel()',c);assert.match(html,/33.3%/);assert.doesNotMatch(html,/انتقلت من المرحلة السابقة|<text/);
 vm.runInContext(`openDrawer=fn=>{globalThis.opened=fn()};A.goFunnel({dataset:{v:'in'}})`,c);
 assert.equal((c.opened.body.match(/data-a="openReq"/g)||[]).length,3);
 assert.match(c.opened.body,/f2/); // Case requests are not silently excluded.
});
test('empty funnel percentages are zero and missing dates do not become elapsed times',()=>{
 const c=context();const html=vm.runInContext('funnel()',c);assert.equal((html.match(/class="fn-percent" dir="ltr">0%/g)||[]).length,5);
 vm.runInContext(`REQUESTS.push(mapRequest({id:'x',status:'done',closed_at:'2026-10-01'}))`,c);
 assert.equal(vm.runInContext('pipeStats().avgClose',c),0);
});
test('case creation dates are visible in list cards and board in Riyadh Gregorian time',()=>{
 const c=context();vm.runInContext(`REQUESTS.push(mapRequest({id:'case1',service_type:'case_representation',status:'new',created_at:'2026-10-01T22:30:00Z'}))`,c);
 for(const expression of ['caseTable(REQUESTS)','caseCards(REQUESTS)',"reqBoard(REQUESTS,'cases')"]){const html=vm.runInContext(expression,c);assert.match(html,/تاريخ الطلب/);assert.match(html,/2026/);assert.match(html,/01:30/);}
 assert.equal(vm.runInContext('requestDateLabel({created_at:null})',c),'غير مسجّل');
});
test('Excel export uses visible filtered requests and exports typed operational fields',()=>{
 const c=context();vm.runInContext(`REQUESTS.push(...[
 {id:'visible',service_type:'case_representation',status:'done',customer_phone:'0500123456',price:120.5,created_at:'2026-10-01T22:30:00Z'},
 {id:'hidden',service_type:'case_representation',status:'new'},
 {id:'direct',service_type:'consultation',status:'done'}].map(mapRequest));
 S.kind='cases';S.saved='all';S.f={status:'done'};downloadExcel=(name,columns,rows)=>{globalThis.exported={name,columns,rows}};A.exportRequests();`,c);
 assert.equal(c.exported.rows.length,1);assert.equal(c.exported.rows[0][0],'visible');assert.equal(c.exported.rows[0][3],'0500123456');
 assert.equal(c.exported.rows[0][6],120.5);assert.equal(c.exported.columns[1].type,'date');assert.equal(c.exported.columns[6].type,'money');
 vm.runInContext(`LOG.push(mapActivity({id:'l',request_id:'visible',action_type:'closed',description:'Closed'}));S.logF='closed';A.exportActivity()`,c);
 assert.equal(c.exported.rows[0][2],'visible');
});

const approved=[["استشارة قانونية",200],["طلب دراسة قضية",400],["مراجعة عقد",300],["صياغة عقد",700],["خدمات ناجز",300],["إعداد مذكرة قانونية",500],["صياغة خطاب رسمي",400],["الاعتراض على مخالفة حكومية",500],["تجهيز صحيفة دعوى",600],["حضور جلسة قضائية نيابة عن العميل",300],["تقديم طلب تنفيذ عبر ناجز",300],["قضية نفقة",3800],["قضية حضانة",3800],["قضية زيارة أبناء",3800],["قضية عمالية",4000],["مطالبة مالية حتى 100 ألف",4000],["طلب خلع",3800],["قضية فسخ نكاح",4000],["مطالبة بأضرار مركبة",4000]];
for(const [i,[name,price]] of approved.entries()){
 test('approved classification, price and archive — '+name,()=>{
   const c=context();c.name=name;c.price=price;
   const item=vm.runInContext('CATALOG.find(x=>x.name===name)',c);
   assert.equal(item.price,price);
   c.item=item;
   const row=vm.runInContext(`(()=>{const x=catalogSelection(item.key,'',String(price));
     return mapRequest({id:'r',service_type:x.type,service_name:x.name,price:x.price,payment_status:x.payment,ops_channel:'linkedin'})})()`,c);
   assert.equal(row.kind,i<11?'direct':'cases');assert.equal(row.service,item.key);
   assert.equal(row.source,'linkedin');assert.equal(row.service_name,name);assert.equal(row.price,price);
   assert.equal(row.payment,'manual_pending');
 });
}
test('manual choices distinguish zero, missing price and invalid amount',()=>{
 const c=context();assert.equal(vm.runInContext('CATALOG.length',c),21);
 for(const key of ['custom_case','custom_service']){
   c.key=key;
   assert.equal(vm.runInContext("catalogSelection(key,'عنوان','').payment",c),'pending_quote');
   assert.equal(vm.runInContext("catalogSelection(key,'عنوان','0').payment",c),'manual_pending');
   assert.equal(vm.runInContext("catalogSelection(key,'عنوان','11.75').price",c),11.75);
   assert.throws(()=>vm.runInContext("catalogSelection(key,'','0')",c));
   assert.throws(()=>vm.runInContext("catalogSelection(key,'عنوان','','paid')",c));
 }
 for(const price of ['','1e4','-1','1.234','NaN']){c.price=price;assert.throws(()=>vm.runInContext("catalogSelection('consultation','',price)",c));}
 assert.throws(()=>vm.runInContext("catalogSelection('tahaqaq_full','','100')",c));
 assert.equal(vm.runInContext("mapRequest({service_type:'tahaqaq_full',price:299}).price",c),299);
});
test('source filters, service reports and Excel include the same external order',()=>{
 const c=context();vm.runInContext(`REQUESTS.push(mapRequest({id:'x',ops_channel:'instagram',source:'cases',service_type:'case_representation',service_name:'قضية حضانة',price:0,payment_status:'manual_pending',status:'done'}));
 S.kind='cases';S.f={source:'instagram',service:'custody_case'};S.q='إنستغرام';downloadExcel=(name,cols,rows)=>globalThis.exported=rows;A.exportRequests();`,c);
 assert.equal(c.exported[0][9],'إنستغرام');assert.equal(c.exported[0][6],0);
 assert.equal(vm.runInContext("serviceGroups()[0].name",c),'قضية حضانة');
 assert.doesNotMatch(vm.runInContext('caseTable(REQUESTS)',c),/بانتظار التسعير/);
 assert.equal(vm.runInContext("intakeSource({source:'external_direct',details:'طلب خارجي — المصدر: اتصال'})",c),'call');
});
test('one confirmed external creation despite repeated dispatch, no global refresh or second verification',async()=>{
 const c=actionContext();c.fields={qName:'Test',qPhone:'0501234567',qSrc:'call',qSv:'labor_case',qPrice:'4100',qDet:'Test'};
 let finish;c.waiting=new Promise(resolve=>finish=resolve);c.calls=[];
 vm.runInContext(`document.querySelector=s=>s.startsWith('#q')?{value:fields[s.slice(1)]}:null;LIVE.store={user:{id:ME,role:'admin'},rows:{},requireUser(){},insert:async(t,row)=>{calls.push(row);await waiting;return {...row,id:'n',created_at:'2026-12-20'}},deferredAudit:async()=>''};
 go=key=>globalThis.route=key;LIVE.refresh=()=>{throw Error('global reload')};globalThis.b={dataset:{k:'case',nonce:'nonce'},setAttribute(){},removeAttribute(){}}`,c);
 const p=vm.runInContext('Promise.all([A.qaSave(b),A.qaSave(b)])',c);assert.equal(c.calls.length,1);finish();await p;
 assert.equal(c.route,'cases');assert.equal(c.calls[0].ops_nonce,'nonce');assert.equal(c.calls[0].price,4100);
 assert.equal(c.calls[0].source,'cases');assert.equal(c.calls[0].ops_channel,'call');assert.equal(c.calls[0].payment_status,'manual_pending');
 assert.equal(vm.runInContext("REQ('n').service",c),'labor_case');
});
test('inactive identity fails before dispatch and uncertain writes are never replayed',async()=>{
 const c=actionContext();c.count=0;
 await vm.runInContext("LIVE.store.user.id='other';LIVE.run('request:r',async()=>count++)",c);
 assert.equal(c.count,0);
 await vm.runInContext("LIVE.store.user.id=ME;LIVE.run('request:r',async()=>{count++;throw Error('network')})",c);
 assert.equal(c.count,1);assert.equal(c.toasts.at(-1),'network');
});
test('request and deletion share an in-flight lock, local metrics exclude deleted rows',async()=>{
 const c=actionContext();let finish;c.waiting=new Promise(resolve=>finish=resolve);c.count=0;
 vm.runInContext("REQUESTS.push(mapRequest({id:'x',price:420,status:'new'}));rebuildMetrics()",c);
 const p=vm.runInContext("LIVE.run('request:x',()=>waiting)",c);
 await vm.runInContext("LIVE.run('delete:x',async()=>count++)",c);assert.equal(c.count,0);
 finish({data:{id:'x',price:420,status:'done',closed_at:new Date()}});await p;
 assert.equal(vm.runInContext("earned('direct')",c),420);
 vm.runInContext("replaceRows(REQUESTS,[]);rebuildMetrics()",c);
 assert.equal(vm.runInContext("earned('direct')+NOTIFS.length",c),0);
});
test('a partial read cannot erase a confirmed deletion while the order is present; a confirmed approval clears it',async()=>{
 const c=context();await vm.runInContext(`(async()=>{
   ME='a'; LIVE.store={user:{id:ME,role:'admin'},pendingDeletes:async()=>[]};
   REQUESTS.push({id:'r'}); LIVE.deletes=[{id:'d',request_id:'r',status:'pending',requested_by:'a'}];
   await LIVE.refresh(['deletes']);
 })()`,c);
 assert.equal(vm.runInContext("deleteActionLabel('r')",c),'بانتظار اعتماد الحذف');
 assert.ok(vm.runInContext('LIVE.errors.deletes',c));
 await vm.runInContext("REQUESTS.length=0;LIVE.refresh(['deletes'])",c);
 assert.equal(vm.runInContext('LIVE.deletes.length',c),0);
 assert.equal(vm.runInContext('LIVE.errors.deletes',c),undefined);
});
test('ticket mappings preserve server statuses and ignore an older refresh after close',async()=>{
 const c=context();
 for(const [status,expected] of [['pending','open'],['new','open'],['open','open'],['converted','converted'],['closed','closed'],['resolved','closed'],['other','unknown']]){
  c.status=status;const row=vm.runInContext('mapTicket({id:17,status})',c);
  assert.equal(row.id,'17');assert.equal(row.dbStatus,status);assert.equal(row.status,expected);
 }
 await vm.runInContext(`(async()=>{
  TICKETS.push(mapTicket({id:'t',status:'closed'}));
  LIVE.store={all:async()=>{LIVE.supportVersion++;return [{id:'t',status:'new'}]}};
  await LIVE.refresh(['support']);
 })()`,c);
 assert.equal(vm.runInContext("TICKETS[0].status",c),'closed');
});
