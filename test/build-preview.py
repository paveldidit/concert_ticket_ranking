# Baut test/vorschau.html: eine Datei mit inline CSS/JS, Speicher-Ersatz und Demo-Daten (ohne echte Hördaten).
# Aufruf aus app/: python3 test/build-preview.py
css=open('style.css').read(); core=open('core.js').read(); app=open('app.js').read()
shim="""<script>try{localStorage.getItem('x')}catch(e){const m={};Object.defineProperty(window,'localStorage',{value:{getItem:k=>k in m?m[k]:null,setItem:(k,v)=>{m[k]=String(v)},removeItem:k=>{delete m[k]},clear:()=>{for(const k in m)delete m[k]}}})}
(function(){const mk=(n,p,t)=>Array.from({length:n},(_,i)=>({id:p+'X'+i+'abcdef',name:i==1?'Symphony No. 9 in D Minor, Op. 125 "Choral": IV. Presto – Allegro assai (Remastered 2019 Version)':i==2?'Ab':(t+' Number '+i),artist:'Artist '+(i%7),album:t==='Track'?'Album '+(i%5):undefined,plays:300-i,image:null,thumb:null,added:'2026-12-08'}));
window.__demo={version:1,generated_at:'2026-12-08T08:16:21+0100',data_from:'2019-12-16',data_until:'2026-12-07',top_n:256,tracks:mk(40,'t','Track'),albums:mk(40,'a','Album'),artists:mk(40,'r','Artist'),merges:[],flags:[{type:'artists',name:'Artist 3',id:'x',merge_into:'y'}]};})();</script>"""
html=f"""<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Concert Ticket preview</title><style>{css}</style></head><body><div id="app" class="app"></div><div id="toast" class="toast" role="status" aria-live="polite"></div>{shim}<script>{core}</script><script>{app}</script></body></html>"""
open('test/vorschau.html','w').write(html)
