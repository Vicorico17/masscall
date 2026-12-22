import test from 'node:test'
import assert from 'node:assert/strict'
import {demoSpendAvailable} from '../lib/demo.js'
import './block-network.mjs'
import handler from '../api/demo.js?guard'

test('no sponsor authority disables discovery and all new demo work before body or transport',async t=>{
  assert.equal(demoSpendAvailable(),false)
  const fetch=t.mock.method(globalThis,'fetch',()=>assert.fail('unexpected transport'))
  let reads=0
  for(const [method,action,status] of [['GET','config',200],['GET','ready',503],['POST','start',503],['POST','call',503],['POST','status',503]]){
    const res={writeHead(code){this.code=code},end(body){this.body=JSON.parse(body)}}
    await handler({method,url:'/api/demo?action='+action,get body(){reads++;throw Error()}},res)
    assert.equal(res.code,status)
    if(action==='config')assert.deepEqual(res.body,{enabled:false,country:'RO',from:null,turnstileSiteKey:null,recorded:false})
  }
  assert.equal(reads,0)
  assert.equal(fetch.mock.callCount(),0)
})
