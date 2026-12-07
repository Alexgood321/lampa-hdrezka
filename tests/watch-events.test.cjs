'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const source=fs.readFileSync(require('node:path').resolve(__dirname,'../rezka.js'),'utf8')
  .replace('    bootstrap();\n})();',
    '    window.__watch_tests={rezkaWatchLaunch,rezkaWatchInstall,rezkaShadowMediaKey,rezkaShadowPrepare,rezkaCloudResumeSelection,rezkaCloudResumePosition};\n    bootstrap();\n})();');
function harness(){
  const watchers=[],video={currentTime:0,duration:3600};
  function bus(){
    const subscriptions={};
    return {
      follow(type,fn){(subscriptions[type]??=[]).push(fn);},
      remove(type,fn){subscriptions[type]=(subscriptions[type]||[]).filter(x=>x!==fn);},
      send(type,payload){for(const fn of [...(subscriptions[type]||[])])fn(payload);}
    };
  }
  const playerEvents=bus(),videoEvents=bus();
  const storage={rezka_domain:'https://flymaterez.net/',rezka_bridge_url:'https://site.netlify.app',rezka_bridge_token:'a'.repeat(64)};
  const Lampa={
    Storage:{get:(k,d)=>storage[k]??d,set:(k,v)=>storage[k]=v},
    Listener:{follow(){}},
    Player:{listener:playerEvents},PlayerVideo:{listener:videoEvents,video}
  };
  class XHR {
    open(method,url){this.url=url;this.method=method;}
    setRequestHeader(){}
    send(body){
      watchers.push({method:this.method,url:this.url,body:body&&JSON.parse(body)});
      this.status=200;this.responseText=JSON.stringify({ok:true,saved:true});
      this.onload?.();
    }
    abort(){}
  }
  let clock=1_000_000;
  const date={now:()=>clock};
  const window={appready:false};
  vm.runInNewContext(source,{window,Lampa,console:{log(){}},Date:date,URL,
    XMLHttpRequest:XHR,setTimeout(){}},{timeout:5000});
  return{window,selectResume:window.__watch_tests.rezkaCloudResumeSelection,resumePosition:window.__watch_tests.rezkaCloudResumePosition, mediaKey:window.__watch_tests.rezkaShadowMediaKey,prepare:window.__watch_tests.rezkaShadowPrepare,launch:window.__watch_tests.rezkaWatchLaunch,
    install:window.__watch_tests.rezkaWatchInstall,
    playerEvents,videoEvents,watchers,video,clock:(next)=>{clock=next;}};
}
test('initial launch is saved even when external player has no playback events',()=>{
  const h=harness();h.install();
  h.launch({page_url:'https://flymaterez.net/series/drama/111-lucky.html'},
    {title:'Лаки'}, {id:'40',name:'TVShows'}, {id:'1'},{episode_id:'3'},
    'https://cdn.example/movie.mp4');
  assert.equal(h.watchers.length,1);
  assert.equal(h.watchers[0].body.status,'started');
  assert.equal(h.watchers[0].body.episode,'3');
  assert.equal(h.watchers[0].body.translator,'40');
});
test('Lampa built-in timeupdate writes progress and completed status',()=>{
  const h=harness();h.install();
  h.launch({page_url:'https://flymaterez.net/series/drama/111-lucky.html'},
    {title:'Лаки',rezka_resume_position:129},
    {id:'40',name:'TVShows'},{id:'1'},{episode_id:'3'},
    'https://cdn.example/movie.mp4');
  h.playerEvents.send('start',{url:'https://cdn.example/movie.mp4'});
  h.videoEvents.send('canplay');
  assert.equal(h.video.currentTime,129);
  h.clock(1_022_000);
  h.videoEvents.send('timeupdate',{current:120,duration:3600});
  assert.equal(h.watchers.at(-1).body.status,'progress');
  assert.equal(h.watchers.at(-1).body.position,120);
  h.videoEvents.send('ended');
  assert.equal(h.watchers.at(-1).body.status,'completed');
  h.playerEvents.send('destroy');
});

test('full TMDB details omit media_type: recover series and movie type from trusted shape',()=>{
  const h=harness();
  assert.equal(h.mediaKey({id:42,source:'tmdb',first_air_date:'2020-01-01',number_of_seasons:1},null,true),'tmdb:tv:42');
  assert.equal(h.mediaKey({id:43,source:'tmdb',release_date:'2020-01-01'},null,false),'tmdb:movie:43');
  assert.equal(h.mediaKey({id:42,source:'tmdb',media_type:'series'},null,true),'tmdb:tv:42');
  assert.equal(h.mediaKey({id:42,source:'tmdb',media_type:'tv'},null,true),'tmdb:tv:42');
});
test('full activity method and identity can supply absent card source and media_type',()=>{
  const h=harness();
  assert.equal(h.mediaKey({id:42},{source:'tmdb',id:42,method:'tv'},true),'tmdb:tv:42');
  assert.equal(h.mediaKey({id:42,source:'tmdb'},{id:42,method:'tv'},true),'tmdb:tv:42');
  assert.equal(h.mediaKey({id:42,source:'tmdb'},null,true),'');
  assert.equal(h.mediaKey({id:42,name:'TV',first_air_date:'2020'},null,true),'');
});
test('wrong provider IDs, conflicting sources, media types and selected kinds are rejected',()=>{
  const h=harness();
  for(const [card,ctx,series] of [
    [{id:42,source:'rezka',first_air_date:'2020'},null,true],
    [{id:42,source:'kinopoisk'},{id:42,source:'tmdb',method:'tv'},true],
    [{id:42,source:'tmdb'},{id:43,source:'tmdb',method:'tv'},true],
    [{id:42,tmdb_id:43,source:'tmdb',media_type:'tv'},null,true],
    [{id:42,source:'tmdb',media_type:'movie',first_air_date:'2020'},null,true],
    [{id:42,source:'tmdb',first_air_date:'2020'},null,false],
    [{id:42,source:'tmdb',media_type:'tv'},{id:42,source:'tmdb',method:'movie'},true],
    [{id:42,source:'tmdb',media_type:'tv'},{id:42,source:'kinopoisk',method:'tv'},true]
  ])assert.equal(h.mediaKey(card,ctx,series),'');
});
test('actual SHADOW envelope carries canonical candidate separately from provider IDs',()=>{
  const h=harness();let captured=null;
  h.window.LampaSyncPro={hdrezkaShadow:{version:1,prepare(e){captured=e;return 'one-time';}}};
  const play={url:'https://example.invalid/stream'};
  h.prepare({is_series:true,film_id:'93584'},{id:42,source:'tmdb',first_air_date:'2020'},
    {id:'110',name:'Studio'},{id:'12',name:'1 сезон'},{episode_id:'98',name:'1 серия'},play,
    {source:'tmdb',id:42,method:'tv'});
  assert.equal(captured.media_key,'tmdb:tv:42');
  assert.equal(captured.episode_key,'s1:e1');
  assert.equal(captured.source_recipe.film_id,'93584');
  assert.equal(captured.source_recipe.episode_id,'98');
  assert.equal(play.__lsp_hdrezka_shadow_v1,'one-time');
  assert.equal(h.watchers.length,0);
});

function cloudFixture(){
  const info={film_id:'100',is_series:true,voice:[{id:'4',name:'A'},{id:'5',name:'B'}],
    season:[{id:'13',name:'2 сезон'}],episode:[{season_id:'13',episode_id:'82',name:'3 серия'},
      {season_id:'13',episode_id:'83',name:'4 серия'}]};
  const rec={media_key:'tmdb:tv:999',episode_key:'s2:e3',source_kind:'hdrezka',
    source_key:'hdrezka:100:13:82:5',source_recipe:{film_id:'100',season_id:'13',episode_id:'82',
      translator_id:'5',voice_label:'B'},watched_state:'in_progress',position_seconds:120,duration_seconds:1000};
  return {info,rec};
}
test('cloud selection verifies provider tuple and canonical labels, never seeks a different episode or voice',()=>{
  const h=harness(),{info,rec}=cloudFixture(),selected=h.selectResume(info,rec);
  assert.equal(selected.voiceIndex,1);assert.equal(selected.seasonIndex,0);
  assert.equal(h.resumePosition(selected,info,info.voice[1],info.season[0],info.episode[0]),120);
  assert.equal(h.resumePosition(selected,info,info.voice[0],info.season[0],info.episode[0]),0);
  assert.equal(h.resumePosition(selected,info,info.voice[1],info.season[0],info.episode[1]),0);
  assert.equal(h.resumePosition(null,info,info.voice[1],info.season[0],info.episode[0]),0);
});
test('cloud resume rejects wrong film, missing or duplicate translation, wrong numbering, reset and inconsistent source key',()=>{
  const h=harness(),{info,rec}=cloudFixture();
  for(const [i,r] of [[{...info,film_id:'101'},rec],[{...info,voice:[info.voice[0]]},rec],
    [{...info,voice:[...info.voice,info.voice[1]]},rec],[{...info,episode:[{...info.episode[0],name:'5 серия'}]},rec],
    [info,{...rec,watched_state:'reset'}],[info,{...rec,watched_state:'completed'}],
    [info,{...rec,source_key:'hdrezka:100:13:82:4'}],[info,{...rec,position_seconds:5000}],
    [info,{...rec,source_recipe:{...rec.source_recipe,url:'https://invalid.example'}}]])
    assert.equal(h.selectResume(i,r),null);
});
test('cloud movie resume requires zero season and episode provider IDs and exact voice',()=>{
  const h=harness(),{info,rec}=cloudFixture();
  const i={...info,is_series:false,season:[],episode:[]};
  const r={...rec,media_key:'tmdb:movie:999',episode_key:'movie',
    source_recipe:{...rec.source_recipe,season_id:'0',episode_id:'0'},source_key:'hdrezka:100:0:0:5'};
  const x=h.selectResume(i,r);assert.equal(x.position,120);
  assert.equal(h.resumePosition(x,i,i.voice[1],null,null),120);
  assert.equal(h.resumePosition(x,i,i.voice[0],null,null),0);
});

test('native reservation suppresses every legacy progress write only after actual claim',()=>{
 const h=harness();h.install();let claimed=0;
 h.window.LampaSyncPro={hdrezkaShadow:{version:1,reserveNative:m=>m==='marker',claimNative:m=>{claimed++;return m==='marker';}}};
 h.launch({page_url:'https://flymaterez.net/series/drama/111-lucky.html'},{title:'Test',rezka_resume_position:129},
   {id:'40',name:'Studio'},{id:'1'},{episode_id:'3'},'https://cdn.example/movie.mp4','marker');
 assert.equal(h.watchers.length,0);
 h.playerEvents.send('start',{url:'https://cdn.example/movie.mp4',__lsp_hdrezka_shadow_v1:'marker'});
 h.videoEvents.send('canplay');assert.equal(h.video.currentTime,129);
 h.clock(1022000);h.videoEvents.send('timeupdate',{current:150,duration:3600});
 h.videoEvents.send('pause');h.videoEvents.send('ended');h.playerEvents.send('destroy');
 assert.equal(claimed,1);assert.equal(h.watchers.length,0);
});
test('external handoff or rejected claim resumes original Netlify mode without leaking session marker',()=>{
 for(const native of [true,false]){
  const h=harness();h.install();h.window.LampaSyncPro={hdrezkaShadow:{version:1,reserveNative:()=>true,claimNative:()=>false}};
  h.launch({page_url:'https://flymaterez.net/series/drama/111-lucky.html'},{title:'Test'},
    {id:'40',name:'Studio'},{id:'1'},{episode_id:'3'},'https://cdn.example/movie.mp4','marker');
  assert.equal(h.watchers.length,0);
  h.playerEvents.send(native?'start':'external',{url:'https://cdn.example/movie.mp4',__lsp_hdrezka_shadow_v1:'marker'});
  assert.equal(h.watchers.length,1);assert.equal(h.watchers[0].body.status,'started');
  assert.equal('cloudMarker' in h.watchers[0].body,false);assert.equal('stream' in h.watchers[0].body,false);
 }
});

test('native claim uses exact marker across quality URL rewrite and wrapped start payload',()=>{
 const h=harness();h.install();let claimed=0;
 h.window.LampaSyncPro={hdrezkaShadow:{version:1,reserveNative:()=>true,claimNative:m=>{claimed++;return m==='marker';}}};
 h.launch({page_url:'https://flymaterez.net/series/drama/111-lucky.html'},{title:'Test'},
   {id:'40',name:'Studio'},{id:'1'},{episode_id:'3'},'https://cdn.example/movie.mp4','marker');
 h.playerEvents.send('start',{data:{url:'https://cdn.example/another-quality.mp4',__lsp_hdrezka_shadow_v1:'marker'}});
 h.clock(1022000);h.videoEvents.send('timeupdate',{current:150,duration:3600});h.playerEvents.send('destroy');
 assert.equal(claimed,1);assert.equal(h.watchers.length,0);
});
