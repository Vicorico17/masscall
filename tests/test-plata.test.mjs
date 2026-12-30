import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
test('Simulare izolată de plată, fără acces la rețea',()=>{
  const html=readFileSync(new URL('../public/test-plata.html',import.meta.url),'utf8');
  assert.match(html,/connect-src 'none'/);
  assert.doesNotMatch(html,/https?:|<form|<input|\bfetch\(|localStorage|\bsrc=/);
  const el=()=>({replaceChildren(...kids){this.kids=kids;this.firstElementChild=kids[0]},focus(){}});
  const map={};
  runInNewContext(html.split('<script>')[1].split('</script>')[0],{document:{
    getElementById:id=>map[id]??=el(),createElement:el
  }},{timeout:500});
  const click=(index,units,pattern)=>{
    map.actions.kids[index].onclick();
    assert.equal(map.balance.textContent,String(units));
    assert.match(map.log.kids.at(-1).textContent,pattern);
  };
  click(1,0,/refuzată/);click(0,0,/pregătită/);
  click(0,0,/zero/);click(0,3,/adăugat/);click(0,3,/duplicată/);
  click(1,0,/blocate/);click(0,0,/ignorată/);
  map.reset.onclick();click(0,0,/zero/);click(1,0,/blocate/);click(0,0,/ignorată/);
});