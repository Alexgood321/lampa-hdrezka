'use strict';

// Pure read-only planning helpers. A unique search result is never a verified mapping.
function normTitle(x) {
    return typeof x === 'string' ? x.toLowerCase().replace(/ё/g,'е').replace(/[\s.,:;!?«»“”"'()\[\]{}\-_–—]+/g,'').trim() : '';
}
function mediaIdentity(item,domain) {
    if(!item||typeof item.title!=='string'||!item.title.trim()||item.title.length>200)return null;
    try {
        var url=new URL(item.url,domain),root=new URL(domain);
        if(!/^https?:$/.test(url.protocol)||url.origin!==root.origin||url.username||url.password)return null;
        var match=url.pathname.match(/^\/(films|series|tv-series|cartoons|animation|anime|documentary|shows)\/[^?#]+\.html\/?$/i);
        if(!match)return null;
        var kind=match[1].toLowerCase(),year=String(item.year||'');
        return {key:url.pathname.replace(/\/$/,''),title:item.title.trim(),year:/^(19|20)\d{2}$/.test(year)?year:'',
            kind:kind==='films'?'movie':kind==='series'||kind==='tv-series'?'tv':''};
    }catch(ignore){return null;}
}
function parseCubDump(raw) {
    var shape={input:raw===null?'null':Array.isArray(raw)?'array':typeof raw};
    function fail(reason){return {ok:false,reason:reason,shape:shape};}
    function type(v){return v===null?'null':Array.isArray(v)?'array':typeof v;}
    try {
        if(typeof raw==='string'){
            shape.length=raw.length;
            if(raw.length>4000000)return fail('dump_too_large');
            try{raw=JSON.parse(raw.replace(/^\uFEFF/,''));}catch(ignore){return fail('invalid_json');}
        }
        shape.root=type(raw);
        if(!raw||typeof raw!=='object'||Array.isArray(raw))return fail('invalid_root');
        // Report only allowlisted field presence/types, never raw values or dynamic keys.
        shape.bookmarks=type(raw.bookmarks);
        shape.version=type(raw.version);
        shape.data=type(raw.data);
        shape.results=type(raw.results);
        shape.success=type(raw.success);
        shape.secuses=type(raw.secuses);
        if(!Array.isArray(raw.bookmarks))return fail('bookmarks_not_array');
        shape.count=raw.bookmarks.length;
        if(raw.secuses===false||raw.success===false)return fail('server_rejected');
        if(raw.bookmarks.length>10000)return fail('too_many_bookmarks');
        var version=raw.version;
        if(typeof version==='string'&&/^(0|[1-9]\d{0,15})$/.test(version))version=Number(version);
        if(!Number.isSafeInteger(version)||version<0)return fail('invalid_version');
        var entries=[],invalid=0,opaque=0,opaqueAliases=[];
        for(var i=0;i<raw.bookmarks.length;i++){
            var row=raw.bookmarks[i];
            if(!row||typeof row.type!=='string'||!row.type||!(/^[1-9]\d{0,11}$/.test(String(row.card_id)))||
                (typeof row.card_id!=='string'&&typeof row.card_id!=='number')){
                // The native CUB client also accepts non-TMDB identities. Do not
                // interpret them as missing records, or discard the whole diagnostic.
                if(row&&typeof row.type==='string'&&row.type&&typeof row.card_id==='string'&&
                    row.card_id.length>0&&row.card_id.length<=256){
                    opaque++;
                    // Native Favorite/Bookmarks comparisons can coerce numeric aliases.
                    // Also fence an embedded numeric card.id if present.
                    var data=row.data;
                    if(typeof data==='string'){try{data=JSON.parse(data);}catch(ignore){data=null;}}
                    [row.card_id,data&&data.id].forEach(function(value){
                        if((typeof value==='number'||typeof value==='string')&&String(value).trim()){
                            var n=Number(value);
                            if(Number.isSafeInteger(n)&&n>0&&n<=999999999999)opaqueAliases.push(String(n));
                        }
                    });
                }else invalid++;
                if(!shape.row){
                    shape.row=type(row);
                    shape.rowType=type(row&&row.type);
                    shape.rowCardId=type(row&&row.card_id);
                    shape.rowData=type(row&&row.data);
                }
                continue;
            }
            var card=row.data;
            if(typeof card==='string'){try{card=JSON.parse(card);}catch(ignore){card=null;}}
            var kind=card&&card.original_name&&!card.original_title?'tv':
                card&&card.original_title&&!card.original_name?'movie':'';
            var valid=card&&String(card.id)===String(row.card_id)&&
                (card.source==='tmdb'||card.source==='cub');
            entries.push({type:row.type,id:String(row.card_id),kind:valid?kind:''});
        }
        shape.invalid=invalid;shape.opaque=opaque;
        if(invalid||opaque)return {ok:false,partial:true,reason:invalid?'invalid_bookmark':'opaque_card_id',
            version:version,entries:entries,opaqueAliases:opaqueAliases,shape:shape};
        return {ok:true,version:version,entries:entries,shape:shape};
    }catch(ignore){return fail('invalid_dump');}
}
function inspectCandidate(item,answer,dump,group) {
    if(!item||!item.kind||!item.year||!normTitle(item.title))return {status:'missing_identity'};
    if(!dump||(!dump.ok&&!dump.partial)||!Array.isArray(dump.entries)||['book','history'].indexOf(group)<0)return {status:'cub_unverified'};
    if(!answer||!answer[item.kind]||!Array.isArray(answer[item.kind].results))return {status:'search_unavailable'};
    var source=answer[item.kind],candidates=[],seen=Object.create(null),wanted=normTitle(item.title);
    if(Number(source.total_pages)>1)return {status:'search_partial'};
    for(var i=0;i<source.results.length;i++){
        var c=source.results[i];
        if(!c||!(/^[1-9]\d{0,11}$/.test(String(c.id)))||
            (c.source&&c.source!=='tmdb')||(c.media_type&&c.media_type!==item.kind))continue;
        var isTV=item.kind==='tv';
        var year=String(isTV?c.first_air_date||'':c.release_date||'').slice(0,4);
        var names=isTV?[c.name,c.original_name]:[c.title,c.original_title];
        if(year!==item.year||!names.some(function(n){return normTitle(n)===wanted;}))continue;
        var id=String(c.id);
        if(!seen[id]){seen[id]=true;candidates.push({id:id,kind:item.kind});}
    }
    if(!candidates.length)return {status:'no_exact_candidate'};
    if(candidates.length!==1)return {status:'ambiguous'};
    var match=candidates[0],existing=dump.entries.filter(function(e){return e.id===match.id;});
    if((dump.opaqueAliases||[]).indexOf(match.id)>=0||existing.some(function(e){return e.kind!==match.kind;}))return {status:'id_conflict',id:match.id};
    if(existing.some(function(e){return e.type===group;}))return {status:'already_present',id:match.id};
    return {status:dump.partial?'review_required_partial':'review_required',id:match.id};
}
function sampleItems(rows,domain,limit) {
    var seen=Object.create(null),items=[],invalid=0,duplicates=0,skipped=0;
    (Array.isArray(rows)?rows:[]).forEach(function(row){
        var item=mediaIdentity(row,domain);
        if(!item){invalid++;return;}
        if(seen[item.key]){duplicates++;return;}
        seen[item.key]=true;
        if(items.length>=limit){skipped++;return;}
        items.push(item);
    });
    return {items:items,invalid:invalid,duplicates:duplicates,skipped:skipped};
}

// Target-specific guard for ONE explicitly approved manual add. This does
// not make a mixed dump globally authoritative or enable bulk writes.
function targetState(raw,card,group){
    var d=parseCubDump(raw);
    if((!d.ok&&!d.partial)||!d.shape||d.shape.invalid||
        !card||!['book','history'].includes(group)||
        !/^[1-9]\d{0,11}$/.test(String(card.id))||card.source!=='tmdb')
        return {status:'blocked'};
    var kind=card.original_name&&!card.original_title?'tv':
        card.original_title&&!card.original_name?'movie':'';
    if(!kind)return {status:'blocked'};
    var id=String(card.id),matches=0;
    try{
        if(typeof raw==='string')raw=JSON.parse(raw.replace(/^\uFEFF/,''));
        function numericAlias(x){
            if((typeof x!=='string'&&typeof x!=='number')||!String(x).trim())return '';
            var n=Number(x);return Number.isSafeInteger(n)&&n>0?String(n):'';
        }
        for(var i=0;i<raw.bookmarks.length;i++){
            var row=raw.bookmarks[i],data=row.data;
            if(typeof data==='string'){try{data=JSON.parse(data);}catch(ignore){data=null;}}
            var rowId=String(row.card_id);
            var rowAlias=numericAlias(row.card_id),embedded=numericAlias(data&&data.id);
            if(rowId!==id&&rowAlias!==id&&embedded!==id){
                // An unrelated nonnumeric ID is not a numeric collision, but
                // require inspectable embedded identity before manual writes.
                if(!/^[1-9]\d{0,11}$/.test(rowId)&&(!data||
                    !['string','number'].includes(typeof data.id)||!String(data.id).trim()))
                    return {status:'opaque_unresolved'};
                continue;
            }
            if(rowId!==id||!data||String(data.id)!==id||
                (data.source!=='tmdb'&&data.source!=='cub'))return {status:'conflict'};
            var other=data.original_name&&!data.original_title?'tv':
                data.original_title&&!data.original_name?'movie':'';
            if(other!==kind)return {status:'conflict'};
            if(row.type===group)matches++;
        }
        return {status:matches>1?'conflict':matches===1?'present':'absent',version:d.version,count:d.shape.count};
    }catch(ignore){return {status:'blocked'};}
}
function candidateCard(item,answer,status){
    if(!item||!answer||!status||!['review_required','review_required_partial'].includes(status.status))return null;
    var list=answer[item.kind]&&answer[item.kind].results;
    if(!Array.isArray(list))return null;
    var matches=list.filter(function(c){return c&&String(c.id)===status.id;});
    if(matches.length!==1)return null;
    var c=matches[0],tv=item.kind==='tv';
    var title=tv?c.name:c.title,original=tv?c.original_name:c.original_title;
    var date=tv?c.first_air_date:c.release_date;
    if(typeof title!=='string'||!title.trim()||title.length>250||
        typeof original!=='string'||!original.trim()||original.length>250||
        typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date))return null;
    var out={id:Number(status.id),source:'tmdb'};
    out[tv?'name':'title']=title;
    out[tv?'original_name':'original_title']=original;
    out[tv?'first_air_date':'release_date']=date;
    ['poster_path','backdrop_path'].forEach(function(k){
        if(typeof c[k]==='string'&&/^\/[a-zA-Z0-9._-]{1,200}$/.test(c[k]))out[k]=c[k];
    });
    if(typeof c.overview==='string'&&c.overview.length<=5000)out.overview=c.overview;
    if(Array.isArray(c.genre_ids)&&c.genre_ids.length<=30&&c.genre_ids.every(function(n){return Number.isInteger(n)&&n>0;}))out.genre_ids=c.genre_ids.slice();
    ['vote_average','vote_count','popularity'].forEach(function(k){if(typeof c[k]==='number'&&Number.isFinite(c[k])&&c[k]>=0)out[k]=c[k];});
    return out;
}
module.exports={mediaIdentity,parseCubDump,inspectCandidate,sampleItems,targetState,candidateCard};
