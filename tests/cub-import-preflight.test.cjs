'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const core=require('../adapters/cub-import-preflight.cjs');
const source=fs.readFileSync(path.join(__dirname,'../rezka.js'),'utf8');
const domain='https://rezka.example.invalid';
const item={title:'Пример',year:'2024',url:domain+'/series/drama/777-test.html'};
const tv={id:123,name:'Пример',original_name:'Example',first_air_date:'2024-01-01',source:'tmdb'};
const movie={id:123,title:'Пример',original_title:'Example',release_date:'2024-01-01',source:'tmdb'};
const result=(results=[tv],total_pages=1)=>({tv:{results,total_pages}});
const empty=core.parseCubDump({version:1,bookmarks:[]});
test('embedded runtime exactly matches the tested pure preflight core',()=>{
 const body=fs.readFileSync(path.join(__dirname,'../adapters/cub-import-preflight.cjs'),'utf8')
  .replace(/^'use strict';\s*/,'').replace(/module\.exports=\{mediaIdentity,parseCubDump,inspectCandidate,sampleItems\};\s*$/,'').trim();
 assert.equal(source.split('/* CUB_PREFLIGHT_BEGIN */')[1].split('/* CUB_PREFLIGHT_END */')[0].trim(),body);
});
test('deduplicate same-origin path across query/fragment; reject foreign origins and collection URLs',()=>{
 const list=core.sampleItems([item,{...item,url:item.url+'?x=1#ep'},{...item,url:'https://other.invalid/series/a.html'},
  {...item,url:domain+'/favorites/7/'},{...item,url:'http://rezka.example.invalid/series/a.html'},
  {...item,url:domain+'/films/a.html'},{...item,url:domain+'/anime/b.html'}],domain,2);
 assert.equal(list.items.length,2);assert.equal(list.duplicates,1);assert.equal(list.invalid,3);
 assert.equal(list.skipped,1);assert.equal(list.items[0].kind,'tv');assert.equal(list.items[1].kind,'movie');
});
test('strict type/year/title; unique match is only a review suggestion',()=>{
 const i=core.mediaIdentity(item,domain);
 assert.deepEqual(core.inspectCandidate(i,result(),empty,'book'),{status:'review_required',id:'123'});
 for(const v of [{...tv,first_air_date:'2023-01-01'},{...tv,name:'Wrong',original_name:'Wrong'},
  {...tv,source:'kinopoisk'},{...tv,media_type:'movie'}])
   assert.equal(core.inspectCandidate(i,result([v]),empty,'book').status,'no_exact_candidate');
 assert.equal(core.inspectCandidate(i,result([tv,{...tv,id:124}]),empty,'book').status,'ambiguous');
 assert.equal(core.inspectCandidate(i,result([tv],2),empty,'book').status,'search_partial');
 assert.equal(core.inspectCandidate(i,{},empty,'book').status,'search_unavailable');
 assert.equal(core.inspectCandidate({...i,year:''},result(),empty,'book').status,'missing_identity');
 assert.equal(core.inspectCandidate({...i,kind:''},result(),empty,'book').status,'missing_identity');
});
test('fresh CUB dump validation and numeric ID conflicts fail closed',()=>{
 const d=(rows)=>core.parseCubDump(JSON.stringify({version:7,bookmarks:rows}));
 const row=(card,type='book')=>({type,card_id:card.id,data:JSON.stringify(card)});
 const i=core.mediaIdentity(item,domain);
 assert.equal(core.inspectCandidate(i,result(),d([row(tv)]),'book').status,'already_present');
 assert.equal(core.inspectCandidate(i,result(),d([row(tv,'history')]),'book').status,'review_required');
 assert.equal(core.inspectCandidate(i,result(),d([row(movie)]),'book').status,'id_conflict');
 assert.equal(core.inspectCandidate(i,result(),d([{type:'book',card_id:123,data:'bad'}]),'book').status,'id_conflict');
 for(const bad of [null,'{bad','{}',{bookmarks:[]},{version:1,bookmarks:[{type:'book',card_id:'wrong'}]}])
  assert.equal(core.parseCubDump(bad).ok,false);
 assert.equal(core.inspectCandidate(i,result(),{ok:false},'book').status,'cub_unverified');
});
function harness({switchProfile=false,sourceFailure=false,cubFailure=false,hang=false}={}){
 const reports=[],notices=[],calls=[],timers=new Map();
 let seq=0,late=null;
 const values={rezka_domain:domain,rezka_bridge_url:'https://bridge.example.invalid',
   rezka_bridge_token:'synthetic-bridge-token',rezka_status:'logged'};
 const permit={sync:true,token:'synthetic-cub-token',profile:{id:5}};
 const Lampa={
  Storage:{get:(k,d)=>values[k]??d},Noty:{show:m=>notices.push(m)},Select:{show:o=>reports.push(o)},
  Account:{Permit:permit,Api:{load:(name,params,post)=>{
    calls.push({name,post});return cubFailure?Promise.reject(Error('offline')):Promise.resolve({version:1,bookmarks:[]});
  }}},Api:{search:(params,cb)=>{calls.push({name:'search'});if(hang){late=cb;return;}cb(result());}},
  Favorite:{add(){throw Error('forbidden write');},remove(){throw Error('forbidden delete');}},
  Timeline:{update(){throw Error('forbidden timeline write');}}
 };
 const mocks={
  fetch:(p,cb)=>{calls.push({name:p});if(switchProfile)permit.profile={id:9};
   cb(sourceFailure?'offline':null,p==='/favorites/'?'favorites page':'b-videosaves');},
  favorites:()=>({cats:[{id:'7'}],items:[item],next:true,error:''}),
  history:()=>({items:[{...item,details:'2024'}],error:''}),
  watch:(method,data,ok)=>{calls.push({name:'netlify',method});assert.equal(method,'GET');ok({items:[item]});}
 };
 const code=source.replace('    bootstrap();\n})();',
   '    rezkaFetchFavorites=__mocks.fetch;rezkaParseFavorites=__mocks.favorites;rezkaParseContinue=__mocks.history;rezkaWatchRequest=__mocks.watch;window.__run=cubPreflightRun;\n})();');
 const window={};
 vm.runInNewContext(code,{window,Lampa,URL,__mocks:mocks,console:{log(){}},
  setTimeout:(fn,ms)=>{timers.set(++seq,{fn,ms});return seq;},clearTimeout:id=>timers.delete(id)},{timeout:5000});
 return {run:window.__run,reports,notices,calls,timers,late:()=>late};
}
const settle=async()=>{await Promise.resolve();await Promise.resolve();await Promise.resolve();};
test('real embedded diagnostic uses only GET reads, a fresh dump and bounded searches',async()=>{
 const h=harness();h.run();await settle();
 assert.equal(h.reports.length,1);
 assert.deepEqual(h.calls.map(x=>x.name),['/favorites/','/continue/','netlify','bookmarks/dump','search','search']);
 assert.equal(h.calls.find(x=>x.name==='bookmarks/dump').post,undefined);
 const labels=h.reports[0].items.map(x=>x.title).join('\n');
 assert.match(labels,/записей в CUB: 0/);assert.match(labels,/требуется подтверждение/);
 assert.doesNotMatch(labels,/synthetic-|https:\/\//);
});
test('profile change during read invalidates report and prevents subsequent requests',async()=>{
 const h=harness({switchProfile:true});h.run();await settle();
 assert.equal(h.reports.length,1);assert.deepEqual(h.calls.map(x=>x.name),['/favorites/']);
 assert.match(h.reports[0].items.map(x=>x.title).join('\n'),/изменился/);
});
test('source error and failed CUB dump never become an empty authoritative list',async()=>{
 const h=harness({sourceFailure:true,cubFailure:true});h.run();await settle();
 assert.equal(h.reports.length,1);assert.equal(h.calls.filter(x=>x.name==='search').length,0);
 const labels=h.reports[0].items.map(x=>x.title).join('\n');
 assert.match(labels,/Избранное HD: не подтверждено/);assert.match(labels,/серверный список недоступен/);
});
test('global timeout ends a stuck scan; late callbacks cannot mutate the report',async()=>{
 const h=harness({hang:true});h.run();await settle();
 const global=[...h.timers.values()].find(x=>x.ms===90000);assert.ok(global);global.fn();
 assert.equal(h.reports.length,1);assert.match(h.reports[0].items.map(x=>x.title).join('\n'),/частичный отчёт/);
 const n=h.reports[0].items.length;h.late()(result());await settle();
 assert.equal(h.reports[0].items.length,n);assert.equal(h.reports.length,1);
});

test('CUB numeric string version and BOM are supported; unsafe revisions stay blocked',()=>{
 for(const version of ['0','12345',12345]){
  const d=core.parseCubDump('\uFEFF'+JSON.stringify({version,bookmarks:[]}));
  assert.equal(d.ok,true);assert.equal(d.version,Number(version));
 }
 for(const version of ['1e3','1.2','-1','9007199254740992',null,{},'secret']){
  const d=core.parseCubDump({version,bookmarks:[]});
  assert.equal(d.reason,'invalid_version');
  assert.doesNotMatch(JSON.stringify(d),/secret|9007199254740992/);
 }
});
test('structural diagnostics never expose response values and malformed rows block entire dump',()=>{
 const d=core.parseCubDump({version:'7',bookmarks:[{type:'book',card_id:123,data:tv},
  {type:'book',card_id:'private-user-data',data:'private-token'}],token:'secret-token'});
 assert.equal(d.ok,false);assert.equal(d.reason,'opaque_card_id');assert.equal(d.shape.count,2);
 assert.equal(d.partial,true);assert.equal(d.shape.invalid,0);assert.equal(d.shape.opaque,1);assert.equal(d.shape.rowCardId,'string');
 assert.equal(d.entries.length,1);assert.doesNotMatch(JSON.stringify(d),/private-|secret-token/);
 assert.equal(core.parseCubDump('<html>secret-token</html>').reason,'invalid_json');
 assert.equal(core.parseCubDump({data:{bookmarks:[]}}).reason,'bookmarks_not_array');
});

test('472-row mixed CUB response permits read-only review but never marks a partial dump verified',()=>{
 const rows=Array.from({length:471},(_,i)=>({type:'book',card_id:String(2000+i),data:{...tv,id:2000+i}}));
 rows.push({type:'book',card_id:'external:opaque',data:'private-token'});
 const d=core.parseCubDump({secuses:true,version:7,bookmarks:rows});
 assert.equal(d.ok,false);assert.equal(d.partial,true);assert.equal(d.shape.count,472);
 assert.equal(d.entries.length,471);assert.equal(d.shape.opaque,1);
 assert.equal(core.inspectCandidate(core.mediaIdentity(item,domain),result(),d,'book').status,'review_required_partial');
 assert.doesNotMatch(JSON.stringify(d),/external:opaque|private-token/);
});
test('numeric aliases, embedded card IDs and malformed rows cannot silently authorize a write',()=>{
 const i=core.mediaIdentity(item,domain);
 for(const row of [{type:'book',card_id:'00123',data:'{}'},
 {type:'book',card_id:'external:abc',data:JSON.stringify(tv)},
 {type:'book',card_id:'1.23e2',data:'{}'}]){
 const d=core.parseCubDump({version:1,bookmarks:[row]});
 assert.equal(d.ok,false);assert.equal(d.partial,true);
 assert.equal(core.inspectCandidate(i,result(),d,'book').status,'id_conflict');
 }
 const d=core.parseCubDump({version:1,bookmarks:[null,{type:'book',card_id:'',data:'{}'}]});
 assert.equal(d.ok,false);assert.equal(d.partial,true);assert.equal(d.shape.invalid,2);
 assert.equal(core.parseCubDump({secuses:false,version:1,bookmarks:[]}).reason,'server_rejected');
});
